use super::*;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum Action {
    Begin { password: String },
    Confirm { setup_id: String, code: String },
    Cancel { setup_id: String },
    Disable { password: String, code: String },
}

async fn account(
    app: &App,
    req: &HttpRequest,
) -> Result<(SessionToken, AuthenticatedUser), AppError> {
    if transport::session_cookie_policy(req, &app.config().web_server) != Some(true) {
        return Err(AppError::Forbidden);
    }
    let UserAuth::Session(session) = extract_user_auth(req)? else {
        return Err(AppError::Unauthorized);
    };
    Ok((session, app.user_by_session(session).await?))
}

#[get("/second-factor")]
async fn status(app: Data<App>, req: HttpRequest) -> Result<HttpResponse, Error> {
    let (_, mut user) = account(&app, &req).await?;
    let (_, recovery) = user.factor_account().await?;
    Ok(HttpResponse::Ok().json(serde_json::json!({
        "enabled": recovery.is_some(), "recovery_codes_left": recovery,
        "can_enroll": !user.is_default_user().await?,
    })))
}

#[post("/second-factor")]
async fn manage(
    app: Data<App>,
    req: HttpRequest,
    Json(action): Json<Action>,
) -> Result<HttpResponse, Error> {
    let (session, mut user) = account(&app, &req).await?;
    let (name, _) = user.factor_account().await?;
    if let Action::Cancel { setup_id } = action {
        app.cancel_setup(session, Some(&setup_id)).await;
        return Ok(HttpResponse::NoContent().finish());
    }
    let mut admission = match app.login_admission().try_enter(&name, login_peer_ip(&req)) {
        Ok(guard) => guard,
        Err(refusal) => return Ok(admission_refusal_response(refusal)),
    };
    let result = match action {
        Action::Begin { password } => app
            .begin_setup(session, &mut user, password)
            .await
            .map(Some),
        Action::Confirm { setup_id, code } => app
            .confirm_setup(session, &user, &setup_id, code)
            .await
            .map(|()| None),
        Action::Disable { password, code } => app
            .disable_factor(session, &mut user, password, code)
            .await
            .map(|()| None),
        Action::Cancel { .. } => unreachable!(),
    };
    match result {
        // Beginning enrollment checks only a password. Dropping this reservation
        // must not clear the history of failed second-factor attempts.
        Ok(Some(setup)) => Ok(HttpResponse::Ok().json(&setup)),
        Ok(None) => {
            admission.record_success();
            let mut response = HttpResponse::NoContent().finish();
            if req.cookie(COOKIE_SESSION_TOKEN_NAME).is_some() {
                response.add_removal_cookie(&build_cookie(&app, Duration::ZERO, "", true))?;
            }
            Ok(response)
        }
        Err(AppError::CredentialsWrong | AppError::UserNotFound) => {
            admission.record_failure();
            Err(AppError::CredentialsWrong.into())
        }
        Err(err) => Err(err.into()),
    }
}
