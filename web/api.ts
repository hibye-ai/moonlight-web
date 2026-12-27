import { App, AuthenticateUnauthenticatedResponse, DeleteHostQuery, DeleteUserRequest, DetailedHost, DetailedUser, GetAppImageQuery, GetAppsQuery, GetAppsResponse, GetHostQuery, GetHostResponse, GetHostsResponse, GetUserQuery, GetUsersResponse, PatchUserRequest, PostCancelRequest, PostCancelResponse, PostLoginRequest, PostPairRequest, PostPairResponse1, PostPairResponse2, PostUserRequest, PostWakeUpRequest, PostHostRequest, PostHostResponse, UndetailedHost, PatchHostRequest, GetRolesResponse, UndetailedRole, GetRoleResponse, GetRoleQuery, DeleteRoleQuery, PatchRoleRequest, PostRoleResponse, PostRoleRequest, DetailedRole, GetSessionsResponse, DeleteSessionRequest } from "./api_bindings.js";
import { showNotification } from "./component/notification.js";
import { showMessage, showModal } from "./component/modal/index.js";
import { ApiUserPasswordPrompt } from "./component/modal/login.js";
import { buildUrl } from "./config_.js";
import { getCurrentLanguage, getTranslations } from "./i18n.js";

// IMPORTANT: this should be a bit bigger than the moonlight-common reqwest backend timeout if some hosts are offline!
const API_TIMEOUT = 12000

// -- Any errors related to auth will reload page -> show the auth modal
function handleError(event: ErrorEvent) {
    onError(event.error)
}
function handleRejection(event: PromiseRejectionEvent) {
    onError(event.reason)
}
function onError(error: any) {
    if (error instanceof FetchError) {
        const response = error.getResponse()
        // 401 = Unauthorized
        if (response?.status == 401) {
            window.location.reload()
        }
    }
}

window.addEventListener("error", handleError)
window.addEventListener("unhandledrejection", handleRejection)

export type AuthenticateState = {
    authenticated: boolean
    firstAdminSetup: boolean
}

export type LoginPromptOptions = {
    firstAdminSetup?: boolean
    allowCancel?: boolean
}

type LoginAttemptResult =
    | { status: "ok" }
    | { status: "invalid_credentials" }
    | { status: "cancelled" }
    | { status: "setup_already_completed" }
    | { status: "error", message: string }

type TryLoginOutcome =
    | { status: "authenticated", api: Api }
    | { status: "cancelled" }
    | { status: "retry", firstAdminSetup: boolean }

export async function getApi(): Promise<Api> {
    const host_url = buildUrl("/api")

    let api: Api = { host_url, bearer: null, user: null, role: null }

    const authState = await apiAuthenticateState(api)
    if (authState.authenticated) {
        return api
    }

    let firstAdminSetup = authState.firstAdminSetup
    while (true) {
        const outcome = await tryLoginStep({
            firstAdminSetup,
            allowCancel: false,
        })
        if (outcome.status == "authenticated") {
            return outcome.api
        }
        if (outcome.status == "cancelled") {
            throw new Error("Authentication modal closed before login completed")
        }
        firstAdminSetup = outcome.firstAdminSetup
    }
}

async function tryLoginStep(options?: LoginPromptOptions): Promise<TryLoginOutcome> {
    const host_url = buildUrl("/api")

    let api: Api = { host_url, bearer: null, user: null, role: null }
    const firstAdminSetup = options?.firstAdminSetup === true
    const allowCancel = options?.allowCancel ?? true

    const prompt = new ApiUserPasswordPrompt({
        mode: firstAdminSetup ? "first-admin-setup" : "login",
        allowCancel,
    })
    const userAuth = await showModal(prompt)

    if (userAuth == null) {
        return { status: "cancelled" }
    }

    const request: PostLoginRequest = firstAdminSetup
        ? { name: userAuth.name, password: userAuth.password, first_admin_setup: true }
        : { name: userAuth.name, password: userAuth.password }

    userAuth.name = userAuth.password = ""
    let loginResult: LoginAttemptResult
    try {
        loginResult = await apiLoginDetailed(api, request)
    } finally {
        request.name = request.password = ""
    }
    if (loginResult.status === "cancelled") {
        return allowCancel ? { status: "cancelled" } : { status: "retry", firstAdminSetup: false }
    }
    if (loginResult.status == "ok") {
        if (!await apiAuthenticate(api)) {
            showNotification(getCurrentLanguage() === "ko-KR"
                ? "로그인 세션을 확인하지 못했습니다. 쿠키 설정을 확인하고 다시 로그인하세요."
                : "Couldn't verify the session. Check cookies and sign in again.")
            return { status: "retry", firstAdminSetup: false }
        }
        return { status: "authenticated", api }
    }

    const modalTranslations = getTranslations(getCurrentLanguage()).modal
    if (loginResult.status == "setup_already_completed") {
        await showMessage(modalTranslations.firstAdminAlreadyExists)
        return { status: "retry", firstAdminSetup: false }
    }

    if (loginResult.status == "invalid_credentials") {
        await showMessage(modalTranslations.invalidCredentials)
        return { status: "retry", firstAdminSetup: false }
    }

    return { status: "retry", firstAdminSetup }
}

export async function tryLogin(options?: LoginPromptOptions): Promise<Api | null> {
    const outcome = await tryLoginStep(options)
    return outcome.status == "authenticated" ? outcome.api : null
}

const GET = "GET"
const POST = "POST"
const PATCH = "PATCH"
const DELETE = "DELETE"

export type Api = {
    host_url: string
    bearer: string | null,
    // User cache
    user: DetailedUser | null,
    role: DetailedRole | null,
}

export type ApiFetchInit = {
    json?: any,
    query?: any,
    noTimeout?: boolean,
}

export function isDetailedHost(host: UndetailedHost | DetailedHost): host is DetailedHost {
    return (host as DetailedHost).https_port !== undefined
}

function buildRequest(api: Api, endpoint: string, method: string, init?: ApiFetchInit): [string, RequestInit] {
    const queryObj = init?.query || {};
    const queryParts = [];
    for (const key in queryObj) {
        // Remove all null values from query, these cause problems in rust
        if (queryObj[key] != null) {
            queryParts.push(
                encodeURIComponent(key) + "=" + encodeURIComponent(queryObj[key])
            );
        }
    }
    const queryString = queryParts.length > 0 ? "?" + queryParts.join("&") : "";

    const url = `${api.host_url}${endpoint}${queryString}`

    const headers: any = {
    };

    if (api.bearer) {
        headers["Authorization"] = `Bearer ${api.bearer}`;
    }

    if (init?.json) {
        headers["Content-Type"] = "application/json";
    }

    const request: RequestInit = {
        method: method,
        headers,
        body: init?.json && JSON.stringify(init.json),
        credentials: "include",
        // Never follow a redirect carrying a password, OTP or enrollment secret.
        ...(endpoint === "/login" || endpoint === "/second-factor" ? { redirect: "error" as const, cache: "no-store" as const } : {})
    }

    return [url, request]
}

export class FetchError extends Error {
    private response?: Response

    constructor(type: "timeout", endpoint: string, method: string)
    constructor(type: "failed", endpoint: string, method: string, response: Response, reason?: string)
    constructor(type: "unknown", endpoint: string, method: string, error: Error)

    constructor(type: "timeout" | "failed" | "unknown", endpoint: string, method: string, responseOrError?: Response | any, reason?: string) {
        if (type == "timeout") {
            super(`failed to fetch ${method} at ${endpoint} because of timeout`)
        } else if (type == "failed") {
            const response = responseOrError as Response
            super(`failed to fetch ${method} at ${endpoint} with code ${response?.status} ${reason ? `because of ${reason}` : ""}`)

            this.response = response
        } else if (type == "unknown") {
            const error = responseOrError as Error
            super(`failed to fetch ${method} at ${endpoint} because of ${error}`)
        }
    }

    getResponse(): Response | null {
        return this.response ?? null
    }
}

// An NDJSON line that never terminates is buffered until the guard trips. The streamed
// endpoints emit one record per host/pairing step, so a line is a single JSON object;
// the limit only exists so a broken/hostile upstream cannot grow the buffer unbounded.
export const MAX_STREAMED_LINE_BYTES = 1024 * 1024

class StreamedJsonResponse<Initial, Other> {
    response: Initial

    private reader
    // stream: true keeps a multi-byte UTF-8 character split across two reads intact
    // instead of decoding each half into U+FFFD.
    private decoder = new TextDecoder("utf-8", { fatal: false })
    private bufferedText = ""
    private finished = false

    constructor(body: ReadableStreamDefaultReader, response: Initial) {
        this.reader = body
        this.response = response
    }

    async next(): Promise<Other | null> {
        while (true) {
            // A single read() can deliver multiple NDJSON lines at once (fast local
            // upstreams coalesce chunks). Always drain complete lines from the buffer
            // BEFORE reading again, otherwise trailing lines that arrived in the final
            // chunk are silently dropped (host list stayed "offline" although the
            // "Free" update was already buffered).
            //
            // Only the part before the first newline is consumed; everything after it
            // (which can contain more records, or a partial one) stays buffered.
            const newlineIndex = this.bufferedText.indexOf("\n")
            if (newlineIndex != -1) {
                const line = this.bufferedText.slice(0, newlineIndex)
                this.bufferedText = this.bufferedText.slice(newlineIndex + 1)

                // Blank lines are legal NDJSON separators and carry no record.
                if (line.trim().length == 0) {
                    continue
                }

                return await this.parseLine(line)
            }

            if (this.finished) {
                // EOF: flush the last line, which the server may send without a
                // trailing newline.
                const remainder = this.bufferedText
                this.bufferedText = ""

                return remainder.trim().length > 0 ? await this.parseLine(remainder) : null
            }

            if (this.bufferedText.length > MAX_STREAMED_LINE_BYTES) {
                throw await this.cancelWithError(new Error(`streamed NDJSON line exceeded ${MAX_STREAMED_LINE_BYTES} bytes without a newline`))
            }

            const { done, value } = await this.reader.read()

            if (done) {
                this.finished = true
                // Flush any character the decoder is still holding back.
                this.bufferedText += this.decoder.decode()
                continue
            }

            // stream: true -> incomplete trailing sequences are buffered by the decoder.
            this.bufferedText += this.decoder.decode(value, { stream: true })
        }
    }

    private async parseLine(line: string): Promise<Other> {
        try {
            return JSON.parse(line)
        } catch (e: any) {
            throw await this.cancelWithError(new Error(`failed to parse streamed NDJSON line: ${e?.message ?? e}`))
        }
    }

    /// Stop reading and release the connection; used when the payload is unusable.
    private async cancelWithError(error: Error): Promise<Error> {
        this.finished = true
        this.bufferedText = ""

        try {
            await this.reader.cancel(error)
        } catch {
            // The stream may already be closed; the parse error is what matters.
        }

        return error
    }
}

export async function fetchApi(api: Api, endpoint: string, method: string, init?: { response?: "json" } & ApiFetchInit, timeout?: number): Promise<any>
export async function fetchApi(api: Api, endpoint: string, method: string, init: { response: "ignore" } & ApiFetchInit, timeout?: number): Promise<Response>
export async function fetchApi<Initial, Other>(api: Api, endpoint: string, method: string, init: { response: "jsonStreaming" } & ApiFetchInit, timeout?: number): Promise<StreamedJsonResponse<Initial, Other>>

export async function fetchApi(api: Api, endpoint: string, method: string = GET, init?: { response?: "json" | "ignore" | "jsonStreaming" } & ApiFetchInit, timeout: number = API_TIMEOUT) {
    const [url, request] = buildRequest(api, endpoint, method, init)

    // Pairing can take minutes (waiting for the user to type the PIN on the host).
    // Honor init.noTimeout instead of always applying the 12s API timeout (AbortError).
    if (!init?.noTimeout) {
        request.signal = AbortSignal.timeout(timeout)
    }

    let response
    try {
        response = await fetch(url, request)
    } catch (e: any) {
        throw new FetchError("unknown", endpoint, method, e)
    }

    if (!response.ok) {
        throw new FetchError("failed", endpoint, method, response)
    }

    if (init?.response == "ignore") {
        return response
    }

    if (init?.response == undefined || init.response == "json") {
        const json = await response.json()

        return json
    } else if (init?.response == "jsonStreaming") {
        if (!response.body) {
            throw new FetchError("failed", endpoint, method, response)
        }

        // @ts-ignore
        const stream = new StreamedJsonResponse(response.body?.getReader())
        const data = await stream.next()
        stream.response = data

        return stream
    }
}

async function isFactorChallenge(response: Response): Promise<boolean> {
    if (!response.headers?.get("content-type")?.toLowerCase().startsWith("application/json")) return false
    try {
        return (await response.json())?.second_factor_required === true
    } catch {
        return false
    }
}

async function apiLoginDetailed(api: Api, request: PostLoginRequest & { second_factor?: string }): Promise<LoginAttemptResult> {
    let verifying = !!request.second_factor
    try {
        try {
            await fetchApi(api, "/login", POST, { json: request, response: "ignore" })
        } catch (error) {
            const response = error instanceof FetchError ? error.getResponse() : null
            if (verifying || request.first_admin_setup || response?.status !== 401 || !await isFactorChallenge(response)) throw error
            const { SecondFactorPrompt } = await import("./component/modal/second_factor.js")
            const prompt = new SecondFactorPrompt({ action: "login" })
            const input = await showModal(prompt)
            if (!input) {
                if (prompt.expired) showNotification(getCurrentLanguage() === "ko-KR" ? "인증 시간이 지났습니다. 다시 로그인하세요." : "Verification expired. Sign in again.")
                return { status: "cancelled" }
            }
            verifying = true
            try {
                await fetchApi(api, "/login", POST, { json: { ...request, second_factor: input.code }, response: "ignore" })
            } finally {
                input.code = ""
            }
        }
        return { status: "ok" }
    } catch (error) {
        if (!(error instanceof FetchError)) throw error
        const status = error.getResponse()?.status
        if (status === 409 && request.first_admin_setup) return { status: "setup_already_completed" }
        if (status === 401 || status === 404) {
            if (!verifying) return { status: "invalid_credentials" }
            await showMessage(getCurrentLanguage() === "ko-KR"
                ? "인증에 실패했습니다. 새 인증 코드 또는 사용하지 않은 복구 코드로 다시 로그인하세요."
                : "Verification failed. Sign in again with a new code or an unused recovery code.")
            return { status: "cancelled" }
        }
        const message = status === 429 ? (getCurrentLanguage() === "ko-KR"
            ? "로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요." : "Too many sign-in attempts. Try again later.") : error.message
        showNotification(message)
        return { status: "error", message }
    }
}

export async function apiLogin(api: Api, request: PostLoginRequest): Promise<boolean> {
    return (await apiLoginDetailed(api, request)).status === "ok"
}

export async function apiLogout(api: Api): Promise<boolean> {
    let response
    try {
        response = await fetchApi(api, "/logout", "post", { response: "ignore" })
    } catch (e) {
        throw e
    }

    return true
}

async function parseFirstAdminSetup(response: Response | null): Promise<boolean> {
    if (!response) {
        return false
    }
    const contentType = response.headers?.get?.("content-type") ?? ""
    if (!contentType.toLowerCase().includes("application/json")) {
        return false
    }
    try {
        const body = await response.json() as Partial<AuthenticateUnauthenticatedResponse> | null
        return body?.first_admin_setup === true
    } catch {
        return false
    }
}

export async function apiAuthenticateState(api: Api, retryOnFail?: boolean): Promise<AuthenticateState> {
    const retryOnFail_ = retryOnFail === undefined ? true : retryOnFail

    let response
    try {
        response = await fetchApi(api, "/authenticate", GET, { response: "ignore" })
    } catch (e) {
        if (e instanceof FetchError) {
            const response = e.getResponse()
            if (response?.status == 401) {
                return {
                    authenticated: false,
                    firstAdminSetup: await parseFirstAdminSetup(response),
                }
            } else if (response?.status == 409 && retryOnFail_) {
                // 409 = Conflict, SessionTokenNotFound -> requires a new request
                return await apiAuthenticateState(api, false)
            } else {
                throw e
            }
        }
        throw e
    }

    return {
        authenticated: response != null,
        firstAdminSetup: false,
    }
}

export async function apiAuthenticate(api: Api, retryOnFail?: boolean): Promise<boolean> {
    return (await apiAuthenticateState(api, retryOnFail)).authenticated
}

// Coalesce simultaneous reads from the library, toolbar and settings for this API only.
// Always fetch again after completion so permission changes and retries still work.
const currentUserRequests = new WeakMap<Api, Promise<DetailedUser>>()
export async function apiGetUser(api: Api, query?: GetUserQuery): Promise<DetailedUser> {
    if (query && (query.name != null || query.user_id != null)) {
        return await fetchApi(api, "/user", GET, { query }) as DetailedUser
    }
    if (api.user) return api.user
    const pending = currentUserRequests.get(api)
    if (pending) return pending

    const request = fetchApi(api, "/user", GET, { query: { name: null, user_id: null } }) as Promise<DetailedUser>
    currentUserRequests.set(api, request)
    try {
        return await request
    } finally {
        currentUserRequests.delete(api)
    }
}
export async function apiGetUsers(api: Api): Promise<GetUsersResponse> {
    const response = await fetchApi(api, "/users", GET)

    return response as GetUsersResponse
}
export async function apiPostUser(api: Api, data: PostUserRequest): Promise<DetailedUser> {
    const response = await fetchApi(api, "/user", POST, { json: data })

    return response as DetailedUser
}
export async function apiPatchUser(api: Api, data: PatchUserRequest): Promise<void> {
    await fetchApi(api, "/user", PATCH, {
        json: data,
        response: "ignore"
    })
}
export async function apiDeleteUser(api: Api, data: DeleteUserRequest): Promise<void> {
    await fetchApi(api, "/user", DELETE, {
        json: data,
        response: "ignore"
    })
}

export async function apiGetRoles(api: Api): Promise<GetRolesResponse> {
    const response = await fetchApi(api, "/roles", GET, {
        response: "json"
    })

    return response as GetRolesResponse
}
export async function apiGetRole(api: Api, query: GetRoleQuery): Promise<GetRoleResponse> {
    const response = await fetchApi(api, "/role", GET, {
        query,
        response: "json"
    })
    return response as GetRoleResponse
}
export async function apiPostRole(api: Api, request: PostRoleRequest): Promise<PostRoleResponse> {
    const response = await fetchApi(api, "/role", POST, {
        json: request,
        response: "json"
    });

    return response as PostRoleResponse
}
export async function apiPatchRole(api: Api, request: PatchRoleRequest): Promise<void> {
    await fetchApi(api, "/role", PATCH, {
        json: request,
        response: "ignore",
    })
}
export async function apiDeleteRole(api: Api, query: DeleteRoleQuery): Promise<void> {
    await fetchApi(api, "/role", DELETE, {
        query,
        response: "ignore",
    })
}

export async function apiGetHosts(api: Api): Promise<StreamedJsonResponse<GetHostsResponse, UndetailedHost>> {
    return await fetchApi<GetHostsResponse, UndetailedHost>(api, "/hosts", GET, { response: "jsonStreaming" })
}
export async function apiGetHost(api: Api, query: GetHostQuery): Promise<DetailedHost> {
    const response = await fetchApi(api, "/host", GET, { query })

    return (response as GetHostResponse).host
}
export async function apiPostHost(api: Api, data: PostHostRequest): Promise<DetailedHost> {
    const response = await fetchApi(api, "/host", "post", { json: data })

    return (response as PostHostResponse).host
}
export async function apiPatchHost(api: Api, data: PatchHostRequest): Promise<void> {
    await fetchApi(api, "/host", PATCH, {
        json: data,
        response: "ignore"
    })
}
export async function apiDeleteHost(api: Api, query: DeleteHostQuery): Promise<void> {
    await fetchApi(api, "/host", "delete", { query, response: "ignore" })
}

export async function apiPostPair(api: Api, request: PostPairRequest): Promise<StreamedJsonResponse<PostPairResponse1, PostPairResponse2>> {
    return await fetchApi(api, "/pair", "post", {
        json: request,
        response: "jsonStreaming",
        noTimeout: true
    })
}

export async function apiWakeUp(api: Api, request: PostWakeUpRequest): Promise<void> {
    await fetchApi(api, "/host/wake", "post", {
        json: request,
        response: "ignore"
    })
}

export async function apiGetApps(api: Api, query: GetAppsQuery): Promise<Array<App>> {
    const response = await fetchApi(api, "/apps", GET, { query }) as GetAppsResponse

    return response.apps
}

export async function apiGetAppImage(api: Api, query: GetAppImageQuery): Promise<Blob> {
    const response = await fetchApi(api, "/app/image", GET, {
        query,
        response: "ignore"
    },
        60000)

    return await response.blob()
}

export async function apiHostCancel(api: Api, request: PostCancelRequest): Promise<PostCancelResponse> {
    const response = await fetchApi(api, "/host/cancel", POST, {
        json: request
    })

    return response as PostCancelResponse
}

export async function apiGetSessions(api: Api): Promise<GetSessionsResponse> {
    return await fetchApi(api, "/sessions", GET, { response: "json" }) as GetSessionsResponse
}

export async function apiDeleteSession(api: Api, request: DeleteSessionRequest): Promise<void> {
    await fetchApi(api, "/session", DELETE, { json: request, response: "ignore" })
}

export async function apiDeleteAllSessions(api: Api): Promise<void> {
    await fetchApi(api, "/sessions", DELETE, { response: "ignore" })
}

export async function apiGetServerBackup(api: Api): Promise<any> {
    return await fetchApi(api, "/backup", GET, { response: "json" })
}

export async function apiRestoreServerBackup(api: Api, backup: any): Promise<void> {
    await fetchApi(api, "/backup", POST, { json: backup, response: "ignore" })
}
