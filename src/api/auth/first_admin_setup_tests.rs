//! First-admin bootstrap eligibility, auth middleware, and concurrent setup regressions.
use std::{net::SocketAddr, time::Duration};

use actix_web::{
    App as ActixApp,
    http::{StatusCode, header},
    test,
    web::Data,
};

use crate::{api::api_service, app::App};

fn temp_data_file(label: &str) -> (std::path::PathBuf, std::path::PathBuf) {
    let unique = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("time")
        .as_nanos();
    let dir = std::env::temp_dir().join(format!(
        "moonlight-web-first-admin-{label}-{}-{unique}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    let file = dir.join("data.json");
    (dir, file)
}

async fn app_with(
    label: &str,
    configure: impl FnOnce(&mut common::config::Config),
) -> (Data<App>, std::path::PathBuf) {
    let (dir, file) = temp_data_file(label);
    let mut config = common::config::Config {
        data_storage: common::config::StorageConfig::Json {
            path: file.to_string_lossy().to_string(),
            session_expiration_check_interval: Duration::from_secs(3600),
        },
        ..Default::default()
    };
    config.web_server.first_login_create_admin = true;
    config.web_server.allow_insecure_http_login = true;
    configure(&mut config);
    let app = App::new(config).await.expect("build app");
    (Data::new(app), dir)
}

fn loopback_peer() -> SocketAddr {
    "127.0.0.1:41234".parse().expect("peer addr")
}

#[actix_web::test]
async fn fresh_install_authenticate_returns_no_cache_first_admin_flag() {
    let (app, dir) = app_with("fresh", |_| {}).await;
    let service = test::init_service(ActixApp::new().app_data(app).service(api_service())).await;

    let req = test::TestRequest::get()
        .uri("/api/authenticate")
        .peer_addr(loopback_peer())
        .to_request();
    let resp = test::call_service(&service, req).await;

    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(
        resp.headers()
            .get(header::CACHE_CONTROL)
            .and_then(|v| v.to_str().ok()),
        Some("no-store, no-cache, must-revalidate, private")
    );
    assert_eq!(
        resp.headers()
            .get(header::PRAGMA)
            .and_then(|v| v.to_str().ok()),
        Some("no-cache")
    );

    let body: serde_json::Value = test::read_body_json(resp).await;
    assert_eq!(body, serde_json::json!({ "first_admin_setup": true }));

    let _ = std::fs::remove_dir_all(&dir);
}

#[actix_web::test]
async fn stale_cookie_on_fresh_install_clears_cookie_and_reports_first_admin_setup() {
    let (app, dir) = app_with("stale-fresh", |_| {}).await;
    let service = test::init_service(ActixApp::new().app_data(app).service(api_service())).await;

    let stale_token = "00".repeat(32);
    let req = test::TestRequest::get()
        .uri("/api/authenticate")
        .peer_addr(loopback_peer())
        .insert_header((header::COOKIE, format!("mlSession={stale_token}")))
        .to_request();
    let resp = test::call_service(&service, req).await;

    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    let set_cookie = resp
        .headers()
        .get(header::SET_COOKIE)
        .and_then(|v| v.to_str().ok())
        .expect("stale cookie must be cleared");
    assert!(
        set_cookie.contains("mlSession=;") && set_cookie.contains("Max-Age=0"),
        "expected removal cookie, got: {set_cookie}"
    );

    let body: serde_json::Value = test::read_body_json(resp).await;
    assert_eq!(body, serde_json::json!({ "first_admin_setup": true }));

    let _ = std::fs::remove_dir_all(&dir);
}

#[actix_web::test]
async fn bootstrap_disabled_never_advertises_or_allows_first_admin_setup() {
    let (app, dir) = app_with("disabled", |cfg| {
        cfg.web_server.first_login_create_admin = false;
    })
    .await;
    let service =
        test::init_service(ActixApp::new().app_data(app.clone()).service(api_service())).await;

    let auth_resp = test::call_service(
        &service,
        test::TestRequest::get()
            .uri("/api/authenticate")
            .peer_addr(loopback_peer())
            .to_request(),
    )
    .await;
    assert_eq!(auth_resp.status(), StatusCode::UNAUTHORIZED);
    let auth_body = test::read_body(auth_resp).await;
    assert!(
        !String::from_utf8_lossy(&auth_body).contains("first_admin_setup"),
        "bootstrap-disabled server must not advertise first_admin_setup"
    );

    let login_resp = test::call_service(
        &service,
        test::TestRequest::post()
            .uri("/api/login")
            .peer_addr(loopback_peer())
            .set_json(serde_json::json!({
                "name": "admin",
                "password": "secret",
                "first_admin_setup": true
            }))
            .to_request(),
    )
    .await;
    assert_eq!(login_resp.status(), StatusCode::CONFLICT);
    assert!(!app.has_users().await.expect("has_users"));

    let _ = std::fs::remove_dir_all(&dir);
}

#[actix_web::test]
async fn https_only_cleartext_request_is_not_eligible_for_first_admin_setup() {
    let (app, dir) = app_with("https-only", |cfg| {
        cfg.web_server.session_cookie_secure = true;
        cfg.web_server.allow_insecure_http_login = false;
    })
    .await;
    let service =
        test::init_service(ActixApp::new().app_data(app.clone()).service(api_service())).await;

    let auth_resp = test::call_service(
        &service,
        test::TestRequest::get()
            .uri("/api/authenticate")
            .peer_addr(loopback_peer())
            .to_request(),
    )
    .await;
    assert_eq!(auth_resp.status(), StatusCode::UNAUTHORIZED);
    let auth_body = test::read_body(auth_resp).await;
    assert!(
        !String::from_utf8_lossy(&auth_body).contains("first_admin_setup"),
        "disallowed cleartext transport must not advertise first_admin_setup"
    );

    let login_resp = test::call_service(
        &service,
        test::TestRequest::post()
            .uri("/api/login")
            .peer_addr(loopback_peer())
            .set_json(serde_json::json!({
                "name": "admin",
                "password": "secret",
                "first_admin_setup": true
            }))
            .to_request(),
    )
    .await;
    assert_eq!(login_resp.status(), StatusCode::UPGRADE_REQUIRED);
    assert!(!app.has_users().await.expect("has_users"));

    let _ = std::fs::remove_dir_all(&dir);
}

#[actix_web::test]
async fn existing_install_hides_setup_and_preserves_normal_auth_and_stale_cookie_clearing() {
    let (app, dir) = app_with("existing", |_| {}).await;
    let service =
        test::init_service(ActixApp::new().app_data(app.clone()).service(api_service())).await;

    // 1. Create the first admin through the explicit first-setup login path.
    let create_resp = test::call_service(
        &service,
        test::TestRequest::post()
            .uri("/api/login")
            .peer_addr(loopback_peer())
            .set_json(serde_json::json!({
                "name": "admin",
                "password": "initial-password",
                "first_admin_setup": true
            }))
            .to_request(),
    )
    .await;
    assert_eq!(create_resp.status(), StatusCode::OK);
    let session_cookie = create_resp
        .headers()
        .get(header::SET_COOKIE)
        .and_then(|v| v.to_str().ok())
        .expect("session cookie")
        .split(';')
        .next()
        .expect("cookie pair")
        .to_string();

    // 2. Authenticated session succeeds with 200 OK.
    let authed_resp = test::call_service(
        &service,
        test::TestRequest::get()
            .uri("/api/authenticate")
            .peer_addr(loopback_peer())
            .insert_header((header::COOKIE, session_cookie))
            .to_request(),
    )
    .await;
    assert_eq!(authed_resp.status(), StatusCode::OK);

    // 3. Fresh browser (no cookie) on existing install gets normal 401 without first_admin_setup.
    let fresh_browser_resp = test::call_service(
        &service,
        test::TestRequest::get()
            .uri("/api/authenticate")
            .peer_addr(loopback_peer())
            .to_request(),
    )
    .await;
    assert_eq!(fresh_browser_resp.status(), StatusCode::UNAUTHORIZED);
    let fresh_body = test::read_body(fresh_browser_resp).await;
    assert!(
        !String::from_utf8_lossy(&fresh_body).contains("first_admin_setup"),
        "existing install must never advertise first_admin_setup"
    );

    // 4. Stale cookie on existing install still triggers auth_middleware removal cookie without setup flag.
    let stale_token = "11".repeat(32);
    let stale_resp = test::call_service(
        &service,
        test::TestRequest::get()
            .uri("/api/authenticate")
            .peer_addr(loopback_peer())
            .insert_header((header::COOKIE, format!("mlSession={stale_token}")))
            .to_request(),
    )
    .await;
    assert_eq!(stale_resp.status(), StatusCode::UNAUTHORIZED);
    let set_cookie = stale_resp
        .headers()
        .get(header::SET_COOKIE)
        .and_then(|v| v.to_str().ok())
        .expect("auth_middleware must still clear stale cookie");
    assert!(set_cookie.contains("mlSession=;") && set_cookie.contains("Max-Age=0"));
    let stale_body = test::read_body(stale_resp).await;
    assert!(!String::from_utf8_lossy(&stale_body).contains("first_admin_setup"));

    // 5. A stale first_admin_setup request after setup completes returns 409 Conflict even with matching creds.
    let stale_setup_resp = test::call_service(
        &service,
        test::TestRequest::post()
            .uri("/api/login")
            .peer_addr(loopback_peer())
            .set_json(serde_json::json!({
                "name": "admin",
                "password": "initial-password",
                "first_admin_setup": true
            }))
            .to_request(),
    )
    .await;
    assert_eq!(stale_setup_resp.status(), StatusCode::CONFLICT);
    assert!(stale_setup_resp.headers().get(header::SET_COOKIE).is_none());

    // 6. Normal login (no first_admin_setup field) works as expected.
    let normal_login_resp = test::call_service(
        &service,
        test::TestRequest::post()
            .uri("/api/login")
            .peer_addr(loopback_peer())
            .set_json(serde_json::json!({
                "name": "admin",
                "password": "initial-password"
            }))
            .to_request(),
    )
    .await;
    assert_eq!(normal_login_resp.status(), StatusCode::OK);

    let _ = std::fs::remove_dir_all(&dir);
}

#[actix_web::test]
async fn concurrent_first_admin_setup_allows_only_one_winner_and_conflicts_second() {
    let (app, dir) = app_with("concurrent", |_| {}).await;
    let service =
        test::init_service(ActixApp::new().app_data(app.clone()).service(api_service())).await;

    let req1 = test::TestRequest::post()
        .uri("/api/login")
        .peer_addr(loopback_peer())
        .set_json(serde_json::json!({
            "name": "admin-one",
            "password": "password-one",
            "first_admin_setup": true
        }))
        .to_request();
    let req2 = test::TestRequest::post()
        .uri("/api/login")
        .peer_addr(loopback_peer())
        .set_json(serde_json::json!({
            "name": "admin-two",
            "password": "password-two",
            "first_admin_setup": true
        }))
        .to_request();

    let (resp1, resp2) = futures::future::join(
        test::call_service(&service, req1),
        test::call_service(&service, req2),
    )
    .await;

    let statuses = [resp1.status(), resp2.status()];
    let ok_count = statuses.iter().filter(|&&s| s == StatusCode::OK).count();
    let conflict_count = statuses
        .iter()
        .filter(|&&s| s == StatusCode::CONFLICT)
        .count();

    assert_eq!(
        ok_count, 1,
        "exactly one setup submission must succeed: {statuses:?}"
    );
    assert_eq!(
        conflict_count, 1,
        "the losing concurrent setup submission must return 409 Conflict: {statuses:?}"
    );
    assert!(app.has_users().await.expect("has_users"));

    // Verify only one user exists in storage by attempting normal login for both candidates:
    // exactly one of the two accounts should be able to authenticate.
    let login1 = test::call_service(
        &service,
        test::TestRequest::post()
            .uri("/api/login")
            .peer_addr(loopback_peer())
            .set_json(serde_json::json!({
                "name": "admin-one",
                "password": "password-one"
            }))
            .to_request(),
    )
    .await;
    let login2 = test::call_service(
        &service,
        test::TestRequest::post()
            .uri("/api/login")
            .peer_addr(loopback_peer())
            .set_json(serde_json::json!({
                "name": "admin-two",
                "password": "password-two"
            }))
            .to_request(),
    )
    .await;

    let login_ok_count = [login1.status(), login2.status()]
        .iter()
        .filter(|&&s| s == StatusCode::OK)
        .count();
    assert_eq!(
        login_ok_count, 1,
        "only the single winning admin account must exist"
    );

    let _ = std::fs::remove_dir_all(&dir);
}
