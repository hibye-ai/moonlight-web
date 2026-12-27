import { getCurrentLanguage, getTranslations } from "../../i18n.js"
import { FormModal } from "./form.js"

export type Enrollment = {
    setup_id: string
    secret: string
    qr: string
    recovery_codes: string[]
}

type Step =
    | { action: "login" }
    | { action: "begin" }
    | { action: "confirm", setup: Enrollment | null }
    | { action: "disable", remaining: number }

export type FactorInput = { password: string, code: string }

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text: string) {
    const node = document.createElement(tag)
    node.textContent = text
    return node
}

function field(form: HTMLFormElement, id: string, title: string, autocomplete: "current-password" | "one-time-code") {
    const group = document.createElement("div")
    group.className = "input-div"
    const input = document.createElement("input")
    const label = element("label", title)
    label.htmlFor = input.id = id
    input.type = "password"
    input.autocomplete = autocomplete
    input.required = true
    input.spellcheck = false
    input.autocapitalize = "off"
    group.append(label, input)
    form.append(group)
    return input
}

// One instance per step. No setup data goes in URLs, storage or the clipboard.
export class SecondFactorPrompt extends FormModal<FactorInput> {
    private password?: HTMLInputElement
    private code?: HTMLInputElement
    private setupView?: HTMLElement
    private saved?: HTMLInputElement
    private ko = getCurrentLanguage() === "ko-KR"
    expired = false

    constructor(private step: Step, private expiresAt = Date.now() + 300_000) {
        super()
    }

    mountForm(form: HTMLFormElement) {
        const { step, ko } = this
        const disable = step.action === "disable"
        form.classList.add("factor-form")
        form.append(element("h2", ko ? "2단계 인증" : "Two-step verification"))
        if (step.action === "begin") {
            form.append(element("p", ko ? "인증 앱을 등록하려면 현재 비밀번호를 입력하세요. 등록을 마치면 모든 기기에서 다시 로그인해야 합니다."
                : "Enter your current password to set up an authenticator app. Completing setup signs you out on every device."))
            this.setSubmitLabel(ko ? "등록 시작" : "Set up")
        } else if (disable) {
            form.append(element("p", ko ? "2단계 인증을 사용 중입니다. 남은 복구 코드는 " + step.remaining + "개입니다. 해제하면 모든 기기에서 로그아웃되고 비밀번호만으로 로그인할 수 있습니다."
                : "Two-step verification is on. Recovery codes left: " + step.remaining + ". Turning it off signs out every device and allows password-only sign-in."))
            this.setSubmitLabel(ko ? "인증 해제" : "Turn off")
        } else if (step.action === "confirm") {
            if (step.setup) {
                this.renderSetup(form, step.setup)
                step.setup.secret = step.setup.qr = ""
                step.setup.recovery_codes.fill("")
                step.setup = null
            } else {
                form.append(element("p", ko ? "인증 코드가 올바르지 않습니다. 인증 앱의 새 코드를 입력하세요." : "Invalid code. Enter a new code from the authenticator app."))
            }
            this.setSubmitLabel(ko ? "등록 완료" : "Enable")
        } else {
            form.append(element("p", ko ? "인증 앱의 6자리 코드나 사용하지 않은 복구 코드를 입력하세요. 같은 코드는 한 번만 쓸 수 있습니다."
                : "Enter a six-digit authenticator code or an unused recovery code. Each code works only once."))
            this.setSubmitLabel(ko ? "로그인" : "Sign in")
        }
        if (disable || step.action === "begin") {
            this.password = field(form, "ml-factor-password", getTranslations(getCurrentLanguage()).modal.password, "current-password")
        }
        if (step.action !== "begin") {
            const enroll = step.action === "confirm"
            this.code = field(form, "ml-factor-code", enroll ? (ko ? "인증 앱 코드 6자리" : "Six-digit app code")
                : (ko ? "인증 코드 또는 복구 코드" : "App code or recovery code"), "one-time-code")
            this.code.maxLength = enroll ? 6 : 35
            this.code.minLength = 6
            if (enroll) {
                this.code.inputMode = "numeric"
                this.code.pattern = "[0-9]{6}"
            }
        }
    }

    private renderSetup(form: HTMLFormElement, setup: Enrollment) {
        const ko = this.ko
        const view = document.createElement("div")
        view.className = "factor-setup"
        const qr = document.createElement("img")
        qr.alt = ko ? "인증 앱 등록용 QR 코드" : "QR code for your authenticator"
        qr.src = "data:image/png;base64," + setup.qr
        const manual = document.createElement("details")
        manual.append(element("summary", ko ? "직접 입력할 키 보기" : "Show manual setup key"), element("code", setup.secret))
        this.saved = document.createElement("input")
        this.saved.type = "checkbox"
        this.saved.required = true
        const label = document.createElement("label")
        label.append(this.saved, ko ? "복구 코드를 안전한 곳에 저장했습니다." : "I stored the recovery codes safely.")
        view.append(element("p", ko ? "인증 앱에서 QR 코드를 스캔하고 5분 안에 등록을 마치세요." : "Scan with your authenticator and finish setup within five minutes."),
            qr, manual, element("strong", ko ? "일회용 복구 코드" : "Single-use recovery codes"),
            element("p", ko ? "이 화면에서만 볼 수 있습니다. 기기를 잃어버린 경우 로그인과 인증 해제에 각각 한 개가 필요합니다."
                : "Shown only here. If you lose your device, keep one code for sign-in and another for turning verification off."),
            element("code", setup.recovery_codes.join("\n")), label)
        form.append(view)
        this.setupView = view
    }

    reset() {
        if (this.password) this.password.value = ""
        if (this.code) this.code.value = ""
        if (this.saved) this.saved.checked = false
    }

    protected override clearSensitiveFields() {
        this.reset()
        this.setupView?.querySelector("img")?.removeAttribute("src")
        this.setupView?.querySelectorAll("code").forEach(node => { node.textContent = "" })
        this.setupView?.replaceChildren()
        if (this.step.action === "confirm") this.step.setup = null
    }

    submit(): FactorInput | null {
        if (this.saved && !this.saved.checked) return null
        return { password: this.password?.value ?? "", code: this.code?.value.trim() ?? "" }
    }

    override async onFinish(signal: AbortSignal) {
        const close = new AbortController()
        const cancel = () => close.abort()
        const timer = window.setTimeout(() => {
            this.expired = true
            cancel()
        }, Math.max(0, this.expiresAt - Date.now()))
        signal.addEventListener("abort", cancel, { once: true })
        window.addEventListener("pagehide", cancel, { once: true })
        if (signal.aborted) cancel()
        if (this.setupView) {
            const container = this.setupView.closest(".modal-content")
            if (container) container.scrollTop = 0
        } else {
            (this.password ?? this.code)?.focus()
        }
        try {
            return await super.onFinish(close.signal)
        } finally {
            window.clearTimeout(timer)
            signal.removeEventListener("abort", cancel)
            window.removeEventListener("pagehide", cancel)
        }
    }
}
