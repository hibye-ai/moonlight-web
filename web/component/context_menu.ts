import { Component } from "../component/index.js"
import { getCurrentLanguage, getTranslations } from "../i18n.js"
import { showNotification } from "./notification.js"
import { ListComponent } from "./list.js"

let trigger: HTMLElement | null = null

document.addEventListener("click", () => removeContextMenu())
document.addEventListener("keydown", event => {
    if (!contextMenuElement || contextMenuElement.classList.contains("context-menu-disabled")) return
    if (event.key === "Escape") {
        event.preventDefault()
        removeContextMenu(true)
        return
    }
    if (!contextMenuElement.contains(document.activeElement)) return
    const items = Array.from(contextMenuElement.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"))
    const index = items.findIndex(item => item === document.activeElement)
    if (!items.length) return
    let next: number
    switch (event.key) {
        case "ArrowDown": next = (index + 1) % items.length; break
        case "ArrowUp": next = (index + items.length - 1) % items.length; break
        case "Home": next = 0; break
        case "End": next = items.length - 1; break
        default: return
    }
    event.preventDefault()
    items[next].focus()
})
document.addEventListener("focusin", event => {
    if (contextMenuElement && !contextMenuElement.contains(event.target as Node)) removeContextMenu()
})

export type ContextMenuElement = {
    name: string,
    callback(event: MouseEvent): void
    classes?: string[]
}

export type ContextMenuInit = {
    elements?: ContextMenuElement[]
}

const contextMenuElement = document.getElementById("context-menu")
const contextMenuList = new ListComponent<ContextMenuElementComponent>([], {
    listClasses: ["context-menu-list"]
})

export function setContextMenu(event: MouseEvent, init?: ContextMenuInit) {
    const i = getTranslations(getCurrentLanguage()).common
    event.preventDefault()
    event.stopPropagation()

    if (contextMenuElement == null) {
        showNotification(i.missingContextMenu)
        return;
    }

    removeContextMenu()
    if (!init?.elements?.length) return
    trigger = event.target instanceof Element ? event.target.closest<HTMLElement>("button, [role='button']") : null
    const keyboard = event.type === "click" && event.detail === 0
    const anchor = keyboard ? trigger?.getBoundingClientRect() : null
    const x = anchor?.left ?? event.clientX
    const y = anchor?.bottom ?? event.clientY
    trigger?.setAttribute("aria-expanded", "true")
    contextMenuList.batch(() => {
        for (const element of init.elements ?? []) {
            contextMenuList.append(new ContextMenuElementComponent(element))
        }
    })

    contextMenuList.mount(contextMenuElement)
    contextMenuElement.classList.remove("context-menu-disabled")

    // Keep the menu inside the viewport
    const rect = contextMenuElement.getBoundingClientRect()
    const margin = 8
    const left = Math.max(margin, Math.min(x, window.innerWidth - rect.width - margin))
    const top = Math.max(margin, Math.min(y, window.innerHeight - rect.height - margin))
    contextMenuElement.style.setProperty("left", `${left}px`)
    contextMenuElement.style.setProperty("top", `${top}px`)
    contextMenuElement.scrollTop = 0
    if (keyboard) contextMenuElement.querySelector("button")?.focus({ preventScroll: true })
}

export function removeContextMenu(restoreFocus = false) {
    if (!contextMenuElement || contextMenuElement.classList.contains("context-menu-disabled")) return
    const anchor = trigger
    trigger = null
    anchor?.removeAttribute("aria-expanded")
    contextMenuElement.classList.add("context-menu-disabled")
    contextMenuList.clear()
    if (restoreFocus) anchor?.focus({ preventScroll: true })
}

class ContextMenuElementComponent implements Component {
    private nameElement: HTMLElement = document.createElement("button")

    constructor(element: ContextMenuElement) {
        this.nameElement.innerText = element.name

        this.nameElement.classList.add("context-menu-element")
        this.nameElement.setAttribute("type", "button")

        this.nameElement.addEventListener("click", event => {
            removeContextMenu(event.detail === 0)
            element.callback(event)
        })

        // Also register right click for certain devices which make left click hard: https://github.com/MrCreativ3001/moonlight-web-stream/issues/55
        this.nameElement.addEventListener("contextmenu", event => {
            event.preventDefault()
            removeContextMenu()

            element.callback(event)
        }, { passive: false })

        if (element.classes) {
            this.nameElement.classList.add(...element.classes)
        }
    }

    mount(parent: Element): void {
        parent.appendChild(this.nameElement)
    }
    unmount(parent: Element): void {
        parent.removeChild(this.nameElement)
    }
}
