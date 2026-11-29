import { ComponentEvent } from "../index.js"
import { getCurrentLanguage, getTranslations } from "../../i18n.js"
import { InputComponent } from "../input.js"
import { FormModal } from "./form.js"
import { toggleStoredTheme } from "../../theme.js"
import { icon } from "../icons.js"

export type UserAuth = {
    name: string,
    password: string
}

export type LoginModalMode = "login" | "first-admin-setup"

export type LoginModalOptions = {
    mode?: LoginModalMode,
    allowCancel?: boolean,
}

export class ApiUserPasswordPrompt extends FormModal<UserAuth> {

    private mode: LoginModalMode
    private allowCancel: boolean
    private brand: HTMLDivElement = document.createElement("div")
    private text: HTMLElement = document.createElement("h2")
    private subtitle: HTMLElement = document.createElement("p")
    private errorText: HTMLParagraphElement = document.createElement("p")
    private themeButton: HTMLButtonElement = document.createElement("button")

    private name: InputComponent
    private password: InputComponent
    private passwordConfirm: InputComponent | null = null
    private passwordFile: InputComponent | null = null

    constructor(options?: LoginModalOptions) {
        super()
        this.mode = options?.mode ?? "login"
        this.allowCancel = options?.allowCancel ?? true
        this.setCancelVisible(this.allowCancel)

        const i = getTranslations(getCurrentLanguage()).modal
        const ui = getTranslations(getCurrentLanguage()).ui
        const isFirstAdminSetup = this.mode === "first-admin-setup"

        this.setSubmitLabel(isFirstAdminSetup ? i.createAdminSubmit : i.login)
        this.brand.classList.add("login-brand")
        this.brand.innerHTML = '<span class="brand-glyph" aria-hidden="true"></span><span class="brand-text"><strong>Moonlight</strong><small>Web Console</small></span>'
        this.themeButton.type = "button"
        this.themeButton.classList.add("icon-btn", "login-theme-toggle")
        const syncThemeIcon = () => {
            const light = document.documentElement.dataset.theme === "light"
            this.themeButton.replaceChildren(icon(light ? "moon" : "sun"))
            this.themeButton.title = ui.toggleTheme
            this.themeButton.setAttribute("aria-label", ui.toggleTheme)
        }
        syncThemeIcon()
        this.themeButton.addEventListener("click", () => { toggleStoredTheme(); syncThemeIcon() })
        this.brand.appendChild(this.themeButton)
        this.text.innerText = isFirstAdminSetup ? i.createAdminTitle : i.login
        this.text.classList.add("login-title")
        this.subtitle.innerText = isFirstAdminSetup ? i.createAdminSubtitle : i.loginSubtitle
        this.subtitle.classList.add("login-subtitle")

        this.errorText.classList.add("login-error")
        this.errorText.setAttribute("role", "alert")
        this.errorText.setAttribute("aria-live", "polite")
        this.errorText.hidden = true

        this.name = new InputComponent("ml-api-name", "text", i.username, {
            formRequired: true,
            autocomplete: "username"
        })

        this.password = new InputComponent("ml-api-password", "password", i.password, {
            formRequired: true,
            autocomplete: isFirstAdminSetup ? "new-password" : "current-password"
        })

        if (isFirstAdminSetup) {
            this.passwordConfirm = new InputComponent("ml-api-password-confirm", "password", i.confirmPassword, {
                formRequired: true,
                autocomplete: "new-password"
            })
            const clearError = () => this.clearError()
            this.name.addInputListener(clearError)
            this.password.addInputListener(clearError)
            this.passwordConfirm.addInputListener(clearError)
        } else {
            this.passwordFile = new InputComponent("ml-api-password-file", "file", i.passwordAsFile, { accept: ".txt" })
            this.passwordFile.addChangeListener(this.setFilePassword.bind(this))
        }
    }

    protected override allowEscapeCancel(): boolean {
        return this.allowCancel
    }

    private showError(message: string) {
        this.errorText.innerText = message
        this.errorText.hidden = false
    }

    private clearError() {
        this.errorText.innerText = ""
        this.errorText.hidden = true
        this.passwordConfirm?.setCustomValidity("")
    }

    private async setFilePassword(event: ComponentEvent<InputComponent>) {
        const files = event.component.getFiles()
        if (!files) {
            return
        }

        const file = files[0]
        if (!file) {
            return
        }
        const text = await file.text()

        // Remove carriage return and new line
        const password = text
            .replace(/\r/g, "")
            .replace(/\n/g, "")

        this.password.setValue(password)
    }

    reset(): void {
        this.name.reset()
        this.password.reset()
        this.passwordConfirm?.reset()
        this.passwordFile?.reset()
        this.clearError()
    }
    submit(): UserAuth | null {
        if (this.mode === "first-admin-setup") {
            const i = getTranslations(getCurrentLanguage()).modal
            const name = this.name.getValue().trim()
            const password = this.password.getValue()
            const confirmPassword = this.passwordConfirm?.getValue() ?? ""

            if (!name) {
                this.showError(i.usernameRequired)
                this.name.focus()
                return null
            }
            if (!password) {
                this.showError(i.passwordRequired)
                this.password.focus()
                return null
            }
            if (password !== confirmPassword) {
                this.showError(i.passwordMismatch)
                this.passwordConfirm?.setCustomValidity(i.passwordMismatch)
                this.passwordConfirm?.focus()
                return null
            }

            this.clearError()
            return { name, password }
        }

        const name = this.name.getValue()
        const password = this.password.getValue()

        if (name && password) {
            return { name, password }
        } else {
            return null
        }
    }

    onFinish(abort: AbortSignal): Promise<UserAuth | null> {
        // Wait for the modal's visibility transition to start before focusing.
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
            if (!abort.aborted && document.activeElement === document.body) {
                this.name.focus()
            }
        }))
        const abortController = new AbortController()
        abort.addEventListener("abort", abortController.abort.bind(abortController))

        return new Promise((resolve, reject) => {
            super.onFinish(abortController.signal).then((data) => {
                abortController.abort()
                resolve(data)
            }, (data) => {
                abortController.abort()
                reject(data)
            })
        })
    }

    mount(parent: Element): void {
        super.mount(parent)
        document.getElementById("modal-overlay")?.classList.add("modal-login")
    }
    unmount(parent: Element): void {
        super.unmount(parent)
        document.getElementById("modal-overlay")?.classList.remove("modal-login")
    }

    mountForm(form: HTMLFormElement): void {
        form.classList.add("login-form")
        if (this.mode === "first-admin-setup") {
            form.classList.add("login-form-first-admin")
        }
        form.appendChild(this.brand)
        form.appendChild(this.text)
        form.appendChild(this.subtitle)
        this.name.mount(form)

        this.password.mount(form)
        if (this.passwordConfirm) {
            this.passwordConfirm.mount(form)
        }
        if (this.passwordFile) {
            this.passwordFile.mount(form)
        }
        form.appendChild(this.errorText)
    }
}
