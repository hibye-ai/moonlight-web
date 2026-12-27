import { Api, FetchError, fetchApi } from "../api.js"
import { getCurrentLanguage } from "../i18n.js"
import { showMessage, showModal } from "./modal/index.js"
import { Enrollment, SecondFactorPrompt } from "./modal/second_factor.js"
import { showNotification } from "./notification.js"

const endpoint = "/second-factor"

function httpStatus(error: unknown) {
    return error instanceof FetchError ? error.getResponse()?.status : undefined
}

async function confirmEnrollment(api: Api, setup: Enrollment, deadline: number, ko: boolean): Promise<boolean> {
    const setup_id = setup.setup_id
    let completed = false
    try {
        let prompt = new SecondFactorPrompt({ action: "confirm", setup }, deadline)
        for (;;) {
            const input = await showModal(prompt)
            if (!input || Date.now() >= deadline) {
                if (prompt.expired || Date.now() >= deadline) {
                    showNotification(ko ? "인증 시간이 지났습니다. 등록을 다시 시작하세요." : "Enrollment expired. Start setup again.")
                }
                return false
            }
            try {
                await fetchApi(api, endpoint, "POST", { json: { action: "confirm", setup_id, code: input.code }, response: "ignore" })
                completed = true
                return true
            } catch (error) {
                if (httpStatus(error) !== 401) throw error
                prompt = new SecondFactorPrompt({ action: "confirm", setup: null }, deadline)
            } finally {
                input.code = ""
            }
        }
    } finally {
        setup.secret = setup.qr = setup.setup_id = ""
        setup.recovery_codes?.fill("")
        if (!completed) {
            // Expiration on the server also covers closed tabs and network loss.
            void fetchApi(api, endpoint, "POST", { json: { action: "cancel", setup_id }, response: "ignore" }).catch(() => {})
        }
    }
}

export async function manageSecondFactor(api: Api) {
    const ko = getCurrentLanguage() === "ko-KR"
    try {
        const status = await fetchApi(api, endpoint, "GET")
        if (!status?.can_enroll) {
            await showMessage(ko ? "비밀번호로 로그인한 개인 계정에서만 등록할 수 있습니다." : "Sign in with a personal password-protected account to enroll.")
            return
        }
        const prompt = new SecondFactorPrompt(status.enabled ? { action: "disable", remaining: status.recovery_codes_left } : { action: "begin" })
        const input = await showModal(prompt)
        if (!input) return
        try {
            if (status.enabled) {
                await fetchApi(api, endpoint, "POST", { json: { action: "disable", password: input.password, code: input.code }, response: "ignore" })
            } else {
                const deadline = Date.now() + 300_000
                const setup: Enrollment = await fetchApi(api, endpoint, "POST", { json: { action: "begin", password: input.password } })
                input.password = ""
                if (!await confirmEnrollment(api, setup, deadline, ko)) return
            }
        } finally {
            input.code = input.password = ""
        }
        await showMessage(status.enabled
            ? (ko ? "2단계 인증을 해제했습니다. 다시 로그인하세요." : "Two-step verification is off. Sign in again.")
            : (ko ? "2단계 인증을 켰습니다. 인증 앱에 다음 코드가 표시되면 다시 로그인하세요." : "Two-step verification is on. Sign in with the next code in your app."))
        window.location.reload()
    } catch (error) {
        const status = httpStatus(error)
        if (status === 403) {
            showNotification(ko ? "2단계 인증에는 HTTPS와 개인 계정이 필요합니다." : "Two-step verification requires HTTPS and a personal account.")
        } else if (status === 401) {
            showNotification(ko ? "세션이나 입력값을 확인하고 다시 시도하세요." : "Check your session and credentials and try again.")
        } else if (status === 429) {
            showNotification(ko ? "인증 시도가 너무 많습니다. 잠시 후 다시 시도하세요." : "Too many attempts. Try again later.")
        } else {
            showNotification(ko ? "인증 상태를 확인하지 못했습니다. 새로고침 후 다시 확인하세요." : "Couldn't verify the current status. Reload and check again.")
        }
    }
}
