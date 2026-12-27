//! Session lifetime regressions (MW-01, MW-15). These exercise the real
//! `JsonStorage` implementation, not a model of it.
use super::*;
use crate::app::storage::Storage;

async fn storage_in(label: &str) -> (Arc<JsonStorage>, PathBuf) {
    let unique = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("time")
        .as_nanos();
    let dir = std::env::temp_dir().join(format!(
        "moonlight-web-session-{label}-{}-{unique}",
        std::process::id()
    ));
    fs::create_dir_all(&dir).await.expect("create temp dir");
    let file = dir.join("data.json");
    let storage = JsonStorage::load(file.clone(), Duration::from_secs(3600))
        .await
        .expect("load storage");
    (storage, dir)
}

fn user_add(name: &str, role_id: u32) -> StorageUserAdd {
    StorageUserAdd {
        role_id: RoleId(role_id),
        name: name.to_string(),
        password: None,
        client_unique_id: name.to_string(),
    }
}

async fn seed_role(storage: &JsonStorage) -> RoleId {
    storage
        .add_role(StorageRoleAdd {
            name: "Admin".to_string(),
            ty: RoleType::Admin,
            default_settings: Default::default(),
            permissions: Default::default(),
        })
        .await
        .expect("add role")
        .id
}

/// MW-15: authentication must reject an expired session immediately, not only
/// after the periodic sweeper runs.
#[tokio::test]
async fn expired_session_is_rejected_at_lookup() {
    let (storage, dir) = storage_in("expiry").await;
    let role = seed_role(&storage).await;
    let user = storage
        .add_user(user_add("alice", role.0))
        .await
        .expect("user");

    let token = storage
        .create_session_token(user.id, Duration::from_millis(30))
        .await
        .expect("session");

    // Valid before expiry.
    assert!(
        matches!(
            storage.get_user_by_session_token(token).await,
            Ok((id, _)) if id == user.id
        ),
        "a live session must authenticate"
    );

    sleep(Duration::from_millis(60)).await;

    assert!(
        matches!(
            storage.get_user_by_session_token(token).await,
            Err(AppError::SessionTokenNotFound)
        ),
        "an expired session must not authenticate"
    );
    // The expired entry must not linger in the session list either.
    assert!(
        storage.list_sessions().await.expect("sessions").is_empty(),
        "expired session must be swept at lookup"
    );

    let _ = fs::remove_dir_all(&dir).await;
}

/// MW-01: deleting the user must invalidate the sessions that point at it, so
/// a surviving cookie cannot keep reaching owner-scoped resources.
#[tokio::test]
async fn deleting_user_revokes_its_sessions() {
    let (storage, dir) = storage_in("delete").await;
    let role = seed_role(&storage).await;
    let alice = storage
        .add_user(user_add("alice", role.0))
        .await
        .expect("alice");
    let bob = storage
        .add_user(user_add("bob", role.0))
        .await
        .expect("bob");

    let alice_token = storage
        .create_session_token(alice.id, Duration::from_secs(3600))
        .await
        .expect("alice session");
    let bob_token = storage
        .create_session_token(bob.id, Duration::from_secs(3600))
        .await
        .expect("bob session");

    storage.remove_user(alice.id).await.expect("remove alice");

    assert!(
        matches!(
            storage.get_user_by_session_token(alice_token).await,
            Err(AppError::SessionTokenNotFound)
        ),
        "deleted user's session must be rejected"
    );
    assert!(
        matches!(
            storage.get_user_by_session_token(bob_token).await,
            Ok((id, _)) if id == bob.id
        ),
        "unrelated sessions must survive"
    );

    let _ = fs::remove_dir_all(&dir).await;
}

/// MW-01: a role deletion cascades into user deletion, so those users' sessions
/// must be revoked as part of the same transition.
#[tokio::test]
async fn deleting_role_revokes_cascaded_user_sessions() {
    let (storage, dir) = storage_in("role-delete").await;
    let role = seed_role(&storage).await;
    // The successful-cascade fixture must leave an admin in another role.
    let surviving_role = seed_role(&storage).await;
    let root = storage
        .add_user(user_add("root", surviving_role.0))
        .await
        .expect("surviving admin");
    let root_token = storage
        .create_session_token(root.id, Duration::from_secs(3600))
        .await
        .expect("surviving admin session");
    let alice = storage
        .add_user(user_add("alice", role.0))
        .await
        .expect("alice");
    let token = storage
        .create_session_token(alice.id, Duration::from_secs(3600))
        .await
        .expect("session");

    storage.remove_role(role).await.expect("remove role");

    assert!(
        matches!(
            storage.get_user_by_session_token(token).await,
            Err(AppError::SessionTokenNotFound)
        ),
        "session of a cascaded user must be rejected"
    );
    assert_eq!(
        storage
            .get_user_by_session_token(root_token)
            .await
            .expect("surviving session")
            .0,
        root.id,
        "the admin outside the cascade must keep its session"
    );

    let _ = fs::remove_dir_all(&dir).await;
}

/// MW-01: an explicitly requested password change revokes existing sessions.
/// A transparent rehash must not, so logins are not kicked out by hashing
/// upgrades.
#[tokio::test]
async fn password_change_revokes_sessions_but_rehash_does_not() {
    let (storage, dir) = storage_in("password").await;
    let role = seed_role(&storage).await;
    let alice = storage
        .add_user(StorageUserAdd {
            password: Some(StoragePassword::new("correct horse").expect("hash")),
            ..user_add("alice", role.0)
        })
        .await
        .expect("alice");
    let token = storage
        .create_session_token(alice.id, Duration::from_secs(3600))
        .await
        .expect("session");

    // Transparent rehash (different iterations, same password) keeps sessions.
    let rehashed = StoragePassword::new("correct horse").expect("rehash");
    storage
        .modify_user(
            alice.id,
            StorageUserModify {
                password: Some(Some(rehashed.clone())),
                ..Default::default()
            },
        )
        .await
        .expect("rehash");
    assert!(
        storage.get_user_by_session_token(token).await.is_ok(),
        "a rehash must not end existing sessions"
    );

    // A user/admin requested password change does.
    storage
        .modify_user(
            alice.id,
            StorageUserModify {
                password: Some(Some(StoragePassword::new("new password").expect("hash"))),
                revoke_sessions: true,
                ..Default::default()
            },
        )
        .await
        .expect("change password");
    assert!(
        matches!(
            storage.get_user_by_session_token(token).await,
            Err(AppError::SessionTokenNotFound)
        ),
        "a password change must revoke existing sessions"
    );

    let _ = fs::remove_dir_all(&dir).await;
}

#[tokio::test]
async fn activity_refreshes_only_live_sessions_and_never_the_absolute_deadline() {
    let (storage, dir) = storage_in("idle").await;
    let role = seed_role(&storage).await;
    let user = storage
        .add_user(user_add("session-test", role.0))
        .await
        .expect("create test account");
    let token = storage
        .create_session_token(user.id, Duration::from_secs(3600))
        .await
        .expect("create session");
    let idle = storage.idle_timeout;
    assert_eq!(idle, Duration::from_secs(1800));
    {
        let mut sessions = storage.sessions.write().await;
        let entry = sessions.get_mut(&token).expect("session under test");
        entry.created_at -= Duration::from_secs(2700);
        entry.last_seen -= Duration::from_secs(1750);
        assert!(entry.remaining(Instant::now(), idle) <= Duration::from_secs(50));
    }
    let before = storage.list_sessions().await.expect("list sessions");
    assert!(before[0].expires_in_seconds <= 50);
    storage
        .get_user_by_session_token(token)
        .await
        .expect("refresh session");
    let after = storage.list_sessions().await.expect("list sessions");
    assert!((890..=900).contains(&after[0].expires_in_seconds));
    {
        let mut sessions = storage.sessions.write().await;
        let entry = sessions.get_mut(&token).expect("session under test");
        entry.last_seen -= idle;
        assert!(!entry.remaining(Instant::now(), Duration::ZERO).is_zero());
    }
    assert!(
        storage
            .list_sessions()
            .await
            .expect("list sessions")
            .is_empty()
    );
    assert!(matches!(
        storage.get_user_by_session_token(token).await,
        Err(AppError::SessionTokenNotFound)
    ));
    assert!(storage.sessions.read().await.is_empty());
    fs::remove_dir_all(dir).await.expect("cleanup fixture");
}

#[tokio::test]
async fn deleting_the_last_account_does_not_reopen_bootstrap_even_after_reload() {
    let (storage, dir) = storage_in("bootstrap").await;
    let role = seed_role(&storage).await;
    assert!(storage.bootstrap_available().await);
    let user = storage
        .add_first_user(user_add("first", role.0))
        .await
        .expect("create first account");
    assert!(!storage.bootstrap_available().await);
    storage
        .remove_user(user.id)
        .await
        .expect("delete test account");
    let reloaded = JsonStorage::load(dir.join("data.json"), Duration::from_secs(60))
        .await
        .expect("load test storage");
    assert!(!reloaded.bootstrap_available().await);
    assert!(matches!(
        reloaded.add_first_user(user_add("second", role.0)).await,
        Err(AppError::FirstUserAlreadyExists)
    ));
    fs::remove_dir_all(dir).await.expect("cleanup fixture");
}

#[cfg(unix)]
#[tokio::test]
async fn restrict_legacy_store_and_backup_without_following_links_or_recreating_missing_primary() {
    use std::os::unix::fs::{PermissionsExt, symlink};
    let (storage, dir) = storage_in("private-modes").await;
    let primary = dir.join("data.json");
    let backup = dir.join("data.json.bak");
    let data = serde_json::to_vec(&super::Json::snapshot(storage.snapshot_data().await))
        .expect("fixture data");
    let interval = Duration::from_secs(3600);
    for path in [&primary, &backup] {
        fs::write(path, &data).await.expect("write test file");
        fs::set_permissions(path, std::fs::Permissions::from_mode(0o644))
            .await
            .expect("file mode");
    }
    JsonStorage::load(primary.clone(), interval)
        .await
        .expect("load test storage");
    for path in [&primary, &backup] {
        assert_eq!(
            fs::metadata(path)
                .await
                .expect("file mode")
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
        assert_eq!(fs::read(path).await.expect("read test file"), data);
    }
    fs::remove_file(&primary).await.expect("remove test file");
    assert!(JsonStorage::load(primary.clone(), interval).await.is_err());
    symlink(&backup, &primary).expect("create symlink");
    assert!(JsonStorage::load(primary.clone(), interval).await.is_err());
    fs::remove_file(&primary).await.expect("remove test file");
    fs::hard_link(&backup, &primary)
        .await
        .expect("create hard link");
    assert!(JsonStorage::load(primary, interval).await.is_err());
    assert_eq!(fs::read(backup).await.expect("read test file"), data);
    fs::remove_dir_all(dir).await.expect("cleanup fixture");
}

#[tokio::test]
async fn disabling_idle_expiry_preserves_the_absolute_limit() {
    let (_, dir) = storage_in("absolute-only").await;
    let storage = JsonStorage::load_with_idle_timeout(
        dir.join("data.json"),
        Duration::from_secs(60),
        Duration::ZERO,
    )
    .await
    .expect("no idle timer");
    let role = seed_role(&storage).await;
    let user = storage
        .add_user(user_add("session-test", role.0))
        .await
        .expect("create user");
    let token = storage
        .create_session_token(user.id, Duration::from_secs(3600))
        .await
        .expect("issue session");
    {
        let mut sessions = storage.sessions.write().await;
        let entry = sessions.get_mut(&token).expect("stored token");
        entry.created_at -= Duration::from_secs(2700);
        entry.last_seen = entry.created_at;
    }
    storage
        .get_user_by_session_token(token)
        .await
        .expect("no idle cutoff");
    storage
        .sessions
        .write()
        .await
        .get_mut(&token)
        .expect("stored token")
        .created_at -= Duration::from_secs(900);
    assert!(matches!(
        storage.get_user_by_session_token(token).await,
        Err(AppError::SessionTokenNotFound)
    ));
    fs::remove_dir_all(dir)
        .await
        .expect("remove test directory");
}

#[tokio::test]
async fn malformed_versioned_storage_never_becomes_an_empty_legacy_database() {
    let (_, dir) = storage_in("legacy").await;
    let file = dir.join("data.json");
    let reload = || JsonStorage::load(file.clone(), Duration::from_secs(60));
    for text in [
        r#"{"version":"3","hosts":[],"users":{}}"#,
        r#"{"version":"future","hosts":[]}"#,
        r#"{"hosts":[],"users":[]}"#,
    ] {
        fs::write(&file, text)
            .await
            .expect("write invalid account file");
        assert!(reload().await.is_err());
        assert_eq!(
            fs::read_to_string(&file).await.expect("read original file"),
            text
        );
    }
    fs::write(&file, r#"{"hosts":[]}"#)
        .await
        .expect("legacy file");
    assert!(
        reload()
            .await
            .expect("valid legacy host-only installation")
            .bootstrap_available()
            .await
    );
    fs::remove_dir_all(dir)
        .await
        .expect("remove test directory");
}
