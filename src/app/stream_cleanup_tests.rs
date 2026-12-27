use super::*;
use crate::app::storage::{StorageHostAdd, StorageHostCache, StorageHostModify};
use actix_web::{App as WebApp, HttpResponse, HttpServer, web};
use common::config::{Config, StorageConfig, WebServerConfig};
use moonlight_common::{crypto::openssl::OpenSSLCryptoBackend, http::pair::PairingCryptoBackend};
use openssl::{
    pkey::PKey,
    ssl::{SslAcceptor, SslMethod},
    x509::X509,
};
use std::{
    net::TcpListener,
    sync::atomic::{AtomicU32, Ordering},
};
use tokio::time::{advance, pause, resume};

const HOST: [u8; 16] = [7; 16];
const APP: u32 = 42;

#[test]
fn old_config_defaults_to_one_hour_and_zero_opts_out() {
    let mut json = serde_json::to_value(WebServerConfig::default()).expect("serialize defaults");
    json.as_object_mut()
        .expect("object")
        .remove("disconnected_app_timeout_seconds");
    let parse = |value| serde_json::from_value::<WebServerConfig>(value).expect("parse config");
    assert_eq!(parse(json.clone()).disconnected_app_timeout_seconds, 3600);
    json["disconnected_app_timeout_seconds"] = 0.into();
    assert_eq!(parse(json).disconnected_app_timeout_seconds, 0);
}

// An expired weak application keeps clock tests entirely free of network IO.
async fn start(slot: &Arc<Slot>) -> Lease {
    Lease {
        _guard: slot.enter().await,
        slot: slot.clone(),
        target: Some(Target {
            app: AppRef { inner: Weak::new() },
            pin: CredentialPin::default(),
            user_id: UserId(1),
            permissions: StreamPermissions {
                allow_add_hosts: false,
                maximum_bitrate_kbps: None,
                allow_codec_h264: true,
                allow_codec_h265: false,
                allow_codec_av1: false,
                allow_hdr: false,
                allow_transport_webrtc: true,
                allow_transport_websockets: true,
            },
            host_id: HostId(1),
            owner: None,
            address: "127.0.0.1".into(),
            port: 0,
            server: [1; 32],
            client: [2; 32],
            client_id: "test".into(),
            app_id: AppId(APP),
            delay: Duration::from_secs(3600),
        }),
        game: None,
        intentional: false,
    }
}

#[track_caller]
fn check(slot: &Slot, connected: Option<usize>) {
    let state = slot.tracking.lock().expect("tracking");
    assert_eq!(state.as_ref().map(|s| s.connected), connected);
    assert_eq!(
        state.as_ref().is_some_and(|s| s.pending.is_some()),
        connected == Some(0)
    );
}

async fn elapse(seconds: u64) {
    advance(Duration::from_secs(seconds)).await;
    tokio::task::yield_now().await;
}

#[tokio::test(start_paused = true)]
async fn grace_period_starts_at_last_disconnect_and_restarts_on_resume() {
    let slot = Arc::new(Slot::default());
    let mut first = start(&slot).await;
    first.connected(HOST, 0);
    first.connected(HOST, 0);
    let mut second = start(&slot).await;
    second.connected(HOST, APP);
    check(&slot, Some(2));
    drop(first);
    elapse(7200).await;
    check(&slot, Some(1));
    drop(second);
    elapse(3599).await;
    check(&slot, Some(0));
    let mut reconnect = start(&slot).await;
    reconnect.connected(HOST, APP);
    drop(reconnect);
    elapse(3599).await;
    check(&slot, Some(0));
    elapse(1).await;
    check(&slot, None);
}

#[tokio::test(start_paused = true)]
async fn reconnect_in_progress_at_deadline_protects_startup_but_only_success_retires_timer() {
    for succeeds in [false, true] {
        let slot = Arc::new(Slot::default());
        let mut stream = start(&slot).await;
        stream.connected(HOST, 0);
        drop(stream);
        elapse(3599).await;
        let mut attempt = start(&slot).await;
        elapse(2).await;
        check(&slot, Some(0));
        if succeeds {
            attempt.connected(HOST, APP);
            check(&slot, Some(1));
        }
        drop(attempt);
        elapse(1).await;
        check(&slot, succeeds.then_some(0));
    }
}

#[tokio::test(start_paused = true)]
async fn failed_start_foreign_resume_manual_exit_and_replaced_launch_are_not_abandoned() {
    let slot = Arc::new(Slot::default());
    drop(start(&slot).await);
    check(&slot, None);
    let mut foreign = start(&slot).await;
    foreign.connected(HOST, APP);
    drop(foreign);
    check(&slot, None);
    let mut old = start(&slot).await;
    old.connected(HOST, 0);
    let mut fresh = start(&slot).await;
    fresh.connected(HOST, 0);
    drop(old);
    check(&slot, Some(1));
    fresh.intentional_exit();
    drop(fresh);
    check(&slot, None);
    for (id, previous) in [([8; 16], APP), (HOST, APP + 1)] {
        let mut stream = start(&slot).await;
        stream.connected(HOST, 0);
        drop(stream);
        let mut unrelated = start(&slot).await;
        unrelated.connected(id, previous);
        drop(unrelated);
        check(&slot, None);
    }
}

// Serve the actual Moonlight protocol over loopback only. The fixture generates
// ephemeral identities and cannot issue requests to any real Sunshine host.
#[actix_web::test]
async fn only_the_original_paired_game_is_cancelled_once() -> anyhow::Result<()> {
    let http = TcpListener::bind(("127.0.0.1", 0))?;
    let https = TcpListener::bind(("127.0.0.1", 0))?;
    let port = http.local_addr()?.port();
    let tls_port = https.local_addr()?.port();
    let (cert, key) = OpenSSLCryptoBackend.generate_client_identity()?;
    let mut tls = SslAcceptor::mozilla_intermediate_v5(SslMethod::tls())?;
    tls.set_certificate(X509::from_der(cert.to_pem().contents())?.as_ref())?;
    tls.set_private_key(PKey::private_key_from_der(key.to_pem().contents())?.as_ref())?;
    let (client, secret) = OpenSSLCryptoBackend.generate_client_identity()?;
    let pair = StorageHostPairInfo {
        client_certificate: client.to_pem(),
        client_private_key: secret.to_pem(),
        server_certificate: cert.to_pem(),
    };
    let game = web::Data::new(AtomicU32::new(APP));
    let cancels = web::Data::new(AtomicU32::new(0));
    let current = game.clone();
    let count = cancels.clone();
    let server = HttpServer::new(move || {
        let read = current.clone();
        let stop = current.clone();
        let calls = count.clone();
        WebApp::new()
            .route("/serverinfo", web::get().to(move || {
                let id = read.load(Ordering::SeqCst);
                async move {
                    let state = if id == 0 { "FREE" } else { "BUSY" };
                    HttpResponse::Ok().body(format!(r#"<root status_code="200"><hostname>fixture</hostname>
                        <appversion>7.1.0.0</appversion><GfeVersion>3.23</GfeVersion>
                        <uniqueid>07070707-0707-0707-0707-070707070707</uniqueid>
                        <HttpsPort>{tls_port}</HttpsPort><ExternalPort>{port}</ExternalPort>
                        <MaxLumaPixelsHEVC>0</MaxLumaPixelsHEVC><LocalIP>127.0.0.1</LocalIP>
                        <ServerCodecModeSupport>1</ServerCodecModeSupport><PairStatus>1</PairStatus>
                        <currentgame>{id}</currentgame><state>SUNSHINE_SERVER_{state}</state></root>"#))
                }
            }))
            .route("/applist", web::get().to(|| async { r#"<root status_code="200"></root>"# }))
            .route("/cancel", web::get().to(move || {
                calls.fetch_add(1, Ordering::SeqCst);
                stop.store(0, Ordering::SeqCst);
                async { r#"<root status_code="200"><cancel>1</cancel></root>"# }
            }))
    }).workers(1).disable_signals().listen(http)?.listen_openssl(https, tls)?.run();
    let handle = server.handle();
    actix_web::rt::spawn(server);
    let dir = std::env::temp_dir().join(format!("expiry-{}-{port}", std::process::id()));
    std::fs::create_dir(&dir)?;
    let app = App::new(Config {
        data_storage: StorageConfig::Json {
            path: dir.join("fixture.json").to_string_lossy().into_owned(),
            session_expiration_check_interval: Duration::from_secs(3600),
        },
        ..Default::default()
    })
    .await?;
    let mut user = app
        .try_add_first_login("expiry-fixture".into(), "fixture-password".into())
        .await?;
    let permissions = user.role().await?.permissions().await?;
    let record = app
        .inner
        .storage
        .add_host(StorageHostAdd {
            owner: Some(user.id()),
            address: "127.0.0.1".into(),
            http_port: port,
            pair_info: Some(pair.clone()),
            cache: StorageHostCache {
                name: "fixture".into(),
                mac: None,
            },
        })
        .await?;
    let mut host = user.host(record.id).await?;
    let mut lease = host
        .stream_target(&mut user, AppId(APP), &permissions)
        .await?
        .lease
        .expect("cleanup enabled");
    lease.connected(HOST, 0);
    let slot = lease.slot.clone();
    let mut alias = pair.clone();
    alias.client_certificate = pem::Pem::new("CERTIFICATE", vec![3]);
    assert!(Arc::ptr_eq(
        &slot,
        &app.inner.stream_cleanup.for_host(&alias)
    ));
    let target = lease.target.as_ref().expect("tracked launch");
    let original = lease.game.as_ref().expect("tracked launch");
    game.store(APP + 1, Ordering::SeqCst);
    assert!(!target.expire(original).await?);
    game.store(APP, Ordering::SeqCst);
    assert!(
        !target
            .expire(&Game {
                host_uuid: [8; 16],
                app_id: AppId(APP),
                epoch: 0
            })
            .await?
    );
    let mut revoked = permissions.clone();
    revoked.allow_codec_h264 = !revoked.allow_codec_h264;
    let other = host
        .stream_target(&mut user, AppId(APP), &revoked)
        .await?
        .lease
        .expect("cleanup enabled");
    assert!(
        other
            .target
            .as_ref()
            .expect("tracked launch")
            .authorized_host(&app)
            .await
            .is_err()
    );
    drop(other);
    let storage = &app.inner.storage;
    storage
        .modify_host(
            record.id,
            StorageHostModify {
                owner: Some(None),
                ..Default::default()
            },
        )
        .await?;
    assert!(target.authorized_host(&app).await.is_err());
    storage
        .modify_host(
            record.id,
            StorageHostModify {
                owner: Some(Some(user.id())),
                ..Default::default()
            },
        )
        .await?;
    assert_eq!(cancels.load(Ordering::SeqCst), 0);
    pause();
    drop(lease);
    elapse(3599).await;
    check(&slot, Some(0));
    assert_eq!(cancels.load(Ordering::SeqCst), 0);
    advance(Duration::from_secs(1)).await;
    resume();
    timeout(Duration::from_secs(5), async {
        while cancels.load(Ordering::SeqCst) == 0 {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await?;
    drop(slot.enter().await);
    check(&slot, None);
    assert_eq!(cancels.load(Ordering::SeqCst), 1);
    game.store(APP, Ordering::SeqCst);
    let mut next = host
        .stream_target(&mut user, AppId(APP), &permissions)
        .await?
        .lease
        .expect("cleanup enabled");
    next.connected(HOST, 0);
    drop(next);
    check(&slot, Some(0));
    assert!(host.cancel_app(&mut user).await?);
    check(&slot, None);
    assert_eq!(cancels.load(Ordering::SeqCst), 2);
    // Observing an idle host retires a pending game even if someone launches
    // the same app again later. A stale observation must miss a newer timer.
    game.store(APP, Ordering::SeqCst);
    let mut owned = host
        .stream_target(&mut user, AppId(APP), &permissions)
        .await?
        .lease
        .expect("cleanup enabled");
    owned.connected(HOST, 0);
    drop(owned);
    let observation = app
        .inner
        .stream_cleanup
        .pending(&pair)
        .expect("pending launch");
    let mut resumed = host
        .stream_target(&mut user, AppId(APP), &permissions)
        .await?
        .lease
        .expect("cleanup enabled");
    resumed.connected(HOST, APP);
    drop(resumed);
    game.store(0, Ordering::SeqCst);
    let client = Host::client(record, user.host_unique_id().await?).await?;
    observation.observe(&client.server_info().await?);
    check(&slot, Some(0));
    host.undetailed_host(&mut user).await?;
    check(&slot, None);
    assert_eq!(cancels.load(Ordering::SeqCst), 2);
    // A stored cleanup ticket cannot outlive a restore or password change.
    game.store(APP, Ordering::SeqCst);
    let mut last = host
        .stream_target(&mut user, AppId(APP), &permissions)
        .await?
        .lease
        .expect("cleanup enabled");
    last.connected(HOST, 0);
    let ticket = last.target.as_mut().expect("launch");
    let original_pin = ticket.pin;
    ticket.pin.epoch += 1;
    assert!(matches!(
        ticket.authorized_host(&app).await,
        Err(AppError::Forbidden)
    ));
    ticket.pin = original_pin;
    ticket.authorized_host(&app).await?;
    user.set_password(crate::app::password::StoragePassword::new(
        "fixture-changed",
    )?)
    .await?;
    assert!(matches!(
        ticket.authorized_host(&app).await,
        Err(AppError::Forbidden)
    ));
    // Exercise a real timer too. Await its retirement before checking that
    // the revoked ticket made no request, even if the worker was slow to run.
    ticket.delay = Duration::from_secs(1);
    let started = Instant::now();
    drop(last);
    check(&slot, Some(0));
    timeout(Duration::from_secs(5), async {
        while app.inner.stream_cleanup.pending(&pair).is_some() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await?;
    drop(slot.enter().await);
    assert!(started.elapsed() >= Duration::from_secs(1));
    check(&slot, None);
    assert_eq!(cancels.load(Ordering::SeqCst), 2);
    handle.stop(false).await;

    // Reopen the same fixture with cleanup disabled. Pairing and normal
    // connection parameters must still be available without a timer lease.
    let mut config = app.config().clone();
    config.web_server.disconnected_app_timeout_seconds = 0;
    drop(app);
    let disabled = App::new(config).await?;
    let mut account = AuthenticatedUser {
        inner: disabled.user_by_id(user.id()).await?,
        pin: None,
    };
    let launch = account
        .host(host.id())
        .await?
        .stream_target(&mut account, AppId(APP), &permissions)
        .await?;
    assert_eq!(launch.port, port);
    assert!(launch.lease.is_none());
    drop(disabled);
    std::fs::remove_dir_all(dir)?;
    Ok(())
}

impl Lease {
    pub(crate) async fn test_connection() -> (Self, impl Fn() -> Option<usize>) {
        let slot = Arc::new(Slot::default());
        (start(&slot).await, move || {
            slot.tracking
                .lock()
                .expect("tracking")
                .as_ref()
                .map(|t| t.connected)
        })
    }
}
