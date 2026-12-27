//! Synthetic accounts and requests only. No external host, clock changes or real sessions.
use actix_web::{
    App as Server,
    http::{StatusCode, header},
    middleware::from_fn,
    test,
    web::{self, Data},
};
use common::config::{Config, StorageConfig};
use serde_json::{Value, json};
use std::{
    path::PathBuf,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use totp_rs::{Builder, Secret};

use super::{COOKIE_SESSION_TOKEN_NAME, SessionToken, security_headers};
use crate::{api::api_service, app::App};

struct Fixture {
    config: Config,
    dir: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!(
            "auth-{}-{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir(&dir).expect("create fixture directory");
        let mut config = Config {
            data_storage: StorageConfig::Json {
                path: dir.join("data.json").to_string_lossy().into_owned(),
                session_expiration_check_interval: Duration::from_secs(3600),
            },
            ..Default::default()
        };
        config.web_server.session_cookie_secure = true;
        config.web_server.allow_insecure_http_login = false;
        config.web_server.first_login_create_admin = true;
        Self { config, dir }
    }
    async fn app(&self) -> Data<App> {
        Data::new(
            App::new(self.config.clone())
                .await
                .expect("initialize isolated application"),
        )
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn tls() -> test::TestRequest {
    test::TestRequest::default()
        .peer_addr("127.0.0.1:41234".parse().expect("fixture data"))
        .insert_header(("X-Forwarded-Proto", "https"))
}
fn login(code: Option<&str>) -> test::TestRequest {
    tls()
        .method(actix_web::http::Method::POST)
        .uri("/api/login")
        .set_json(json!({"name":"test-a", "password":"test-only-pass", "second_factor":code}))
}
fn manage(token: &str, action: Value) -> test::TestRequest {
    tls()
        .method(actix_web::http::Method::POST)
        .uri("/api/second-factor")
        .insert_header(("Authorization", format!("Bearer {token}")))
        .set_json(action)
}
fn current_code(setup: &Value) -> String {
    time_code(setup, 0)
}
fn time_code(setup: &Value, offset: u64) -> String {
    let secret = Secret::try_from_base32(setup["secret"].as_str().expect("test authenticator key"))
        .expect("test authenticator key");
    Builder::new()
        .with_secret(secret)
        .build()
        .expect("fixture clock")
        .generate(
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("fixture clock")
                .as_secs()
                + offset,
        )
        .to_string()
}
macro_rules! service {
    ($app:expr) => {
        test::init_service(
            Server::new().service(
                web::scope("")
                    .app_data($app.clone())
                    .wrap(from_fn(security_headers))
                    .service(api_service()),
            ),
        )
        .await
    };
}
macro_rules! token {
    ($response:expr) => {{
        let response = $response;
        assert_eq!(response.status(), StatusCode::OK);
        let cookie = response
            .response()
            .cookies()
            .find(|c| c.name() == COOKIE_SESSION_TOKEN_NAME)
            .expect("issued session cookie");
        assert_eq!(cookie.secure(), Some(true));
        assert_eq!(cookie.http_only(), Some(true));
        cookie.value().to_string()
    }};
}

#[actix_web::test]
async fn headers_apply_to_failures_and_hsts_requires_trusted_https() {
    let mut fixture = Fixture::new();
    let app = fixture.app().await;
    let server = service!(app);
    let response = test::call_service(&server, tls().uri("/api/second-factor").to_request()).await;
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    let headers = response.headers();
    for (key, value) in [
        ("X-Frame-Options", "DENY"),
        ("X-Content-Type-Options", "nosniff"),
        ("Referrer-Policy", "no-referrer"),
        ("Strict-Transport-Security", "max-age=15552000"),
    ] {
        assert_eq!(
            headers.get(key).and_then(|v| v.to_str().ok()),
            Some(value),
            "{key}"
        );
    }
    let policy = headers
        .get(header::CONTENT_SECURITY_POLICY)
        .expect("security header")
        .to_str()
        .expect("security header");
    assert!(policy.contains("frame-ancestors 'none'"));
    assert!(policy.contains("script-src 'self' 'wasm-unsafe-eval';"));
    assert!(
        headers
            .get(header::CACHE_CONTROL)
            .expect("security header")
            .to_str()
            .expect("security header")
            .contains("no-store")
    );
    let untrusted = tls()
        .uri("/api/second-factor")
        .peer_addr("192.0.2.1:2345".parse().expect("fixture data"));
    let rejected = test::call_service(&server, untrusted.to_request()).await;
    assert_eq!(rejected.status(), StatusCode::FORBIDDEN);
    assert!(
        !rejected
            .headers()
            .contains_key(header::STRICT_TRANSPORT_SECURITY)
    );
    fixture.config.web_server.allow_insecure_http_login = true;
    let dev = fixture.app().await;
    let server = service!(dev);
    let response = test::call_service(&server, tls().uri("/api/second-factor").to_request()).await;
    assert!(
        !response
            .headers()
            .contains_key(header::STRICT_TRANSPORT_SECURITY)
    );
}

#[actix_web::test]
async fn enrollment_is_confirmed_by_its_own_session_and_recovery_is_single_use() {
    let fixture = Fixture::new();
    let app = fixture.app().await;
    let server = service!(app);
    let first = token!(test::call_service(&server, login(None).to_request()).await);
    let other = token!(test::call_service(&server, login(None).to_request()).await);
    let account_file = || -> Value {
        serde_json::from_slice(
            &std::fs::read(fixture.dir.join("data.json")).expect("read test file"),
        )
        .expect("decode test file")
    };
    assert_eq!(account_file()["version"], "3");
    let begin = || {
        manage(
            &first,
            json!({"action":"begin", "password":"test-only-pass"}),
        )
    };
    let bad = manage(&first, json!({"action":"begin", "password":"wrong"}));
    assert_eq!(
        test::call_service(&server, bad.to_request()).await.status(),
        StatusCode::UNAUTHORIZED
    );
    let setup: Value = test::call_and_read_body_json(&server, begin().to_request()).await;
    assert!(
        setup["qr"]
            .as_str()
            .expect("fixture data")
            .starts_with("iVBOR")
    );
    let cancel = manage(
        &first,
        json!({"action":"cancel", "setup_id":setup["setup_id"]}),
    );
    assert_eq!(
        test::call_service(&server, cancel.to_request())
            .await
            .status(),
        StatusCode::NO_CONTENT
    );
    let old = manage(
        &first,
        json!({"action":"confirm", "setup_id":setup["setup_id"], "code":current_code(&setup)}),
    );
    assert_eq!(
        test::call_service(&server, old.to_request()).await.status(),
        StatusCode::BAD_REQUEST
    );
    let setup: Value = test::call_and_read_body_json(&server, begin().to_request()).await;
    assert_eq!(
        setup["recovery_codes"]
            .as_array()
            .expect("test recovery code")
            .len(),
        8
    );
    let recovery = |i: usize| {
        setup["recovery_codes"][i]
            .as_str()
            .expect("test recovery code")
    };
    let code = current_code(&setup);
    let confirm = |token: &str, value: &str| {
        manage(
            token,
            json!({"action":"confirm", "setup_id":setup["setup_id"], "code":value}),
        )
    };
    for (req, status) in [
        (confirm(&other, &code), StatusCode::BAD_REQUEST),
        (confirm(&first, recovery(0)), StatusCode::UNAUTHORIZED),
        (confirm(&first, &code), StatusCode::NO_CONTENT),
    ] {
        assert_eq!(
            test::call_service(&server, req.to_request()).await.status(),
            status
        );
    }
    for token in [&first, &other] {
        assert!(
            app.user_by_session(SessionToken::decode(token).expect("test session"))
                .await
                .is_err()
        );
    }
    let challenge = test::call_service(&server, login(None).to_request()).await;
    assert_eq!(challenge.status(), StatusCode::UNAUTHORIZED);
    assert!(!challenge.headers().contains_key(header::SET_COOKIE));
    assert_eq!(
        test::read_body_json::<Value, _>(challenge).await,
        json!({"second_factor_required":true})
    );
    let replay = test::call_service(&server, login(Some(&code)).to_request()).await;
    assert_eq!(replay.status(), StatusCode::UNAUTHORIZED);
    // Overlapping attempts can consume exactly one recovery code once.
    let (one, two) = futures::join!(
        test::call_service(&server, login(Some(recovery(0))).to_request()),
        test::call_service(&server, login(Some(recovery(0))).to_request())
    );
    let (good, rejected) = if one.status().is_success() {
        (one, two)
    } else {
        (two, one)
    };
    let active = token!(good);
    assert_eq!(rejected.status(), StatusCode::UNAUTHORIZED);
    let status: Value = test::call_and_read_body_json(
        &server,
        tls()
            .uri("/api/second-factor")
            .insert_header(("Authorization", format!("Bearer {active}")))
            .to_request(),
    )
    .await;
    assert_eq!(
        status,
        json!({"enabled":true,"recovery_codes_left":7,"can_enroll":true})
    );
    let admin = app
        .user_by_session(SessionToken::decode(&active).expect("test session"))
        .await
        .expect("test session")
        .into_admin()
        .await
        .expect("test session");
    let backup = app.export_backup(&admin).await.expect("backup fixture");
    assert_eq!(backup["version"], "4");
    let mut incompatible = backup.clone();
    incompatible["version"] = json!("3");
    assert!(app.import_backup(&admin, incompatible).await.is_err());
    let mut replacement = backup.clone();
    let account = replacement["users"]
        .as_object_mut()
        .expect("fixture data")
        .values_mut()
        .next()
        .expect("fixture data");
    assert_eq!(account["second_factor"], "LocalOnly");
    account["name"] = json!("different");
    assert!(app.import_backup(&admin, replacement).await.is_err());
    let disk = account_file();
    assert_eq!(disk["version"], "4");
    assert!(!disk.to_string().contains(recovery(1)));
    assert!(!backup.to_string().contains("recovery"));
    assert!(!backup.to_string().contains("secret"));
    assert!(app.import_backup(&admin, disk).await.is_err());
    app.import_backup(&admin, backup)
        .await
        .expect("backup fixture");
    let reloaded = fixture.app().await;
    let server = service!(reloaded);
    for spent in [&code[..], recovery(0)] {
        assert_eq!(
            test::call_service(&server, login(Some(spent)).to_request())
                .await
                .status(),
            StatusCode::UNAUTHORIZED
        );
    }
    let active = token!(test::call_service(&server, login(Some(recovery(1))).to_request()).await);
    let disable = |password: &str, code: &str| {
        manage(
            &active,
            json!({"action":"disable", "password":password, "code":code}),
        )
    };
    for (req, status) in [
        (disable("wrong", recovery(2)), StatusCode::UNAUTHORIZED),
        (
            disable("test-only-pass", recovery(0)),
            StatusCode::UNAUTHORIZED,
        ),
        (
            disable("test-only-pass", recovery(2)),
            StatusCode::NO_CONTENT,
        ),
    ] {
        assert_eq!(
            test::call_service(&server, req.to_request()).await.status(),
            status
        );
    }
    assert_eq!(account_file()["version"], "3");
    assert!(
        reloaded
            .user_by_session(SessionToken::decode(&active).expect("test session"))
            .await
            .is_err()
    );
    assert_eq!(
        test::call_service(&server, login(None).to_request())
            .await
            .status(),
        StatusCode::OK
    );
}

#[actix_web::test]
async fn authenticator_login_accepts_a_new_time_step_only_once() {
    let fixture = Fixture::new();
    let app = fixture.app().await;
    let server = service!(app);
    let first = token!(test::call_service(&server, login(None).to_request()).await);
    let begin = manage(
        &first,
        json!({"action":"begin", "password":"test-only-pass"}),
    );
    let setup: Value = test::call_and_read_body_json(&server, begin.to_request()).await;
    let confirm = manage(
        &first,
        json!({"action":"confirm", "setup_id":setup["setup_id"], "code":current_code(&setup)}),
    );
    assert_eq!(
        test::call_service(&server, confirm.to_request())
            .await
            .status(),
        StatusCode::NO_CONTENT
    );
    let wrong_password = login(None).set_json(json!({"name":"test-a", "password":"wrong"}));
    let rejected = test::call_service(&server, wrong_password.to_request()).await;
    assert_eq!(rejected.status(), StatusCode::UNAUTHORIZED);
    assert!(
        !String::from_utf8_lossy(&test::read_body(rejected).await)
            .contains("second_factor_required")
    );
    let code = time_code(&setup, 30);
    let (a, b) = futures::join!(
        test::call_service(&server, login(Some(&code)).to_request()),
        test::call_service(&server, login(Some(&code)).to_request())
    );
    let (success, stale) = if a.status().is_success() {
        (a, b)
    } else {
        (b, a)
    };
    let token = token!(success);
    assert_eq!(stale.status(), StatusCode::UNAUTHORIZED);
    assert!(!stale.headers().contains_key(header::SET_COOKIE));
    let replay = manage(
        &token,
        json!({"action":"disable", "password":"test-only-pass", "code":code}),
    );
    assert_eq!(
        test::call_service(&server, replay.to_request())
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
    let restored = fixture.app().await;
    let server = service!(restored);
    assert_eq!(
        test::call_service(&server, login(Some(&code)).to_request())
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
}

#[actix_web::test]
async fn enrollment_can_be_replaced_cancelled_or_abandoned_without_changing_login() {
    let fixture = Fixture::new();
    let app = fixture.app().await;
    let server = service!(app);
    let first = token!(test::call_service(&server, login(None).to_request()).await);
    let begin = || {
        manage(
            &first,
            json!({"action":"begin", "password":"test-only-pass"}),
        )
        .to_request()
    };
    let old: Value = test::call_and_read_body_json(&server, begin()).await;
    let next: Value = test::call_and_read_body_json(&server, begin()).await;
    let confirm = |setup: &Value| {
        manage(
            &first,
            json!({"action":"confirm", "setup_id":setup["setup_id"], "code":current_code(setup)}),
        )
        .to_request()
    };
    assert_eq!(
        test::call_service(&server, confirm(&old)).await.status(),
        StatusCode::BAD_REQUEST
    );
    let cancel = manage(
        &first,
        json!({"action":"cancel", "setup_id":next["setup_id"]}),
    );
    assert_eq!(
        test::call_service(&server, cancel.to_request())
            .await
            .status(),
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        test::call_service(&server, confirm(&next)).await.status(),
        StatusCode::BAD_REQUEST
    );
    let pending: Value = test::call_and_read_body_json(&server, begin()).await;
    let logout = tls()
        .method(actix_web::http::Method::POST)
        .uri("/api/logout")
        .insert_header(("Authorization", format!("Bearer {first}")));
    assert_eq!(
        test::call_service(&server, logout.to_request())
            .await
            .status(),
        StatusCode::OK
    );
    assert!(
        !test::call_service(&server, confirm(&pending))
            .await
            .status()
            .is_success()
    );
    let reloaded = fixture.app().await;
    let after = service!(reloaded);
    assert_eq!(
        test::call_service(&after, login(None).to_request())
            .await
            .status(),
        StatusCode::OK
    );
}

#[actix_web::test]
async fn failed_persistence_never_issues_a_cookie_or_consumes_a_recovery_code() {
    let fixture = Fixture::new();
    let app = fixture.app().await;
    let server = service!(app);
    let first = token!(test::call_service(&server, login(None).to_request()).await);
    let begin = manage(
        &first,
        json!({"action":"begin", "password":"test-only-pass"}),
    );
    let setup: Value = test::call_and_read_body_json(&server, begin.to_request()).await;
    let confirm = manage(
        &first,
        json!({"action":"confirm", "setup_id":setup["setup_id"], "code":current_code(&setup)}),
    );
    assert_eq!(
        test::call_service(&server, confirm.to_request())
            .await
            .status(),
        StatusCode::NO_CONTENT
    );
    let recovery = setup["recovery_codes"][0].as_str().expect("recovery code");
    let primary = fixture.dir.join("data.json");
    let snapshot = std::fs::read(&primary).expect("initial account file");
    let blocked = fixture.dir.join("data.json.tmp");
    std::fs::create_dir(&blocked).expect("block temp file creation");
    let response = test::call_service(&server, login(Some(recovery)).to_request()).await;
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert!(!response.headers().contains_key(header::SET_COOKIE));
    let message = test::read_body(response).await;
    assert!(!String::from_utf8_lossy(&message).contains("io error"));
    assert_eq!(
        snapshot,
        std::fs::read(&primary).expect("prior file intact")
    );
    std::fs::remove_dir(&blocked).expect("restore storage");
    assert_eq!(
        test::call_service(&server, login(Some(recovery)).to_request())
            .await
            .status(),
        StatusCode::OK
    );
    assert_eq!(
        test::call_service(&server, login(Some(recovery)).to_request())
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
}

#[actix_web::test]
async fn password_only_challenge_does_not_reset_factor_failure_history() {
    let fixture = Fixture::new();
    let app = fixture.app().await;
    let server = service!(app);
    let first = token!(test::call_service(&server, login(None).to_request()).await);
    let setup: Value = test::call_and_read_body_json(
        &server,
        manage(
            &first,
            json!({"action":"begin", "password":"test-only-pass"}),
        )
        .to_request(),
    )
    .await;
    let confirm = |code: &str| {
        manage(
            &first,
            json!({"action":"confirm", "setup_id":setup["setup_id"], "code": code}),
        )
        .to_request()
    };
    assert_eq!(
        test::call_service(&server, confirm(&current_code(&setup)))
            .await
            .status(),
        StatusCode::NO_CONTENT
    );
    let guard = app.login_admission();
    for _ in 1..crate::app::password::ACCOUNT_MAX_FAILURES {
        guard
            .try_enter("test-a", None)
            .expect("fixture failure budget")
            .record_failure();
    }
    let challenge = test::call_service(&server, login(None).to_request()).await;
    assert_eq!(challenge.status(), StatusCode::UNAUTHORIZED);
    let invalid = test::call_service(&server, login(Some("invalid")).to_request()).await;
    assert_eq!(invalid.status(), StatusCode::UNAUTHORIZED);
    let limited = test::call_service(&server, login(None).to_request()).await;
    assert_eq!(limited.status(), StatusCode::TOO_MANY_REQUESTS);
    assert!(!limited.headers().contains_key(header::SET_COOKIE));
}

#[actix_web::test]
async fn older_admin_download_preserves_enrollment_and_spent_code_across_restart() {
    use crate::app::auth::UserAuth;
    let mut fixture = Fixture::new();
    let app = fixture.app().await;
    let server = service!(app);
    let first = token!(test::call_service(&server, login(None).to_request()).await);
    let user = app
        .user_by_session(SessionToken::decode(&first).expect("test token"))
        .await
        .expect("initial account");
    let id = user.id().0;
    let admin = user.into_admin().await.expect("test administrator");
    let previous = app
        .export_backup(&admin)
        .await
        .expect("pre-enrollment backup");
    assert_eq!(previous["version"], "3");
    let setup: Value = test::call_and_read_body_json(
        &server,
        manage(
            &first,
            json!({"action":"begin", "password":"test-only-pass"}),
        )
        .to_request(),
    )
    .await;
    let confirm = manage(
        &first,
        json!({"action":"confirm", "setup_id":setup["setup_id"], "code":current_code(&setup)}),
    );
    assert_eq!(
        test::call_service(&server, confirm.to_request())
            .await
            .status(),
        StatusCode::NO_CONTENT
    );
    let spent = setup["recovery_codes"][0]
        .as_str()
        .expect("test recovery code");
    let active = token!(test::call_service(&server, login(Some(spent)).to_request()).await);
    let admin = app
        .user_by_session(SessionToken::decode(&active).expect("test token"))
        .await
        .expect("second session")
        .into_admin()
        .await
        .expect("test administrator");
    app.import_backup(&admin, previous)
        .await
        .expect("matching pre-enrollment restore");
    assert!(
        app.user_by_session(SessionToken::decode(&active).expect("test token"))
            .await
            .is_err()
    );

    fixture.config.web_server.default_user_id = Some(id);
    fixture.config.web_server.forwarded_header = Some(Default::default());
    let reloaded = fixture.app().await;
    assert!(reloaded.user_by_auth(UserAuth::None).await.is_err());
    assert!(
        reloaded
            .user_by_auth(UserAuth::ForwardedHeaders {
                username: "test-a".into()
            })
            .await
            .is_err()
    );
    let server = service!(reloaded);
    let challenge = test::call_service(&server, login(None).to_request()).await;
    assert_eq!(challenge.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(
        test::read_body_json::<Value, _>(challenge).await,
        json!({"second_factor_required":true})
    );
    let replay = test::call_service(&server, login(Some(spent)).to_request()).await;
    assert_eq!(replay.status(), StatusCode::UNAUTHORIZED);
    assert!(!replay.headers().contains_key(header::SET_COOKIE));
    let unused = setup["recovery_codes"][1]
        .as_str()
        .expect("test recovery code");
    let _session = token!(test::call_service(&server, login(Some(unused)).to_request()).await);
}
