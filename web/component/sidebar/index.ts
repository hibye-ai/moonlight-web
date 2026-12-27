import { getCurrentLanguage, getTranslations } from "../../i18n.js"
import { Component } from "../index.js"
import { showNotification } from "../notification.js"

export interface Sidebar extends Component {
    extended(): void
    unextend(): void
    restoreInputFocus?(): void
}

let sidebarExtended = false
const sidebarRoot = document.getElementById("sidebar-root")
const sidebarParent = document.getElementById("sidebar-parent")
const sidebarButton = document.getElementById("sidebar-button")

sidebarButton?.addEventListener("click", event => {
    toggleSidebar()
    // Keyboard activation keeps focus on the arrow. A pointer returns to the stream.
    if (!sidebarExtended && event.detail > 0) sidebarComponent?.restoreInputFocus?.()
})

// Keep the backdrop through mouseup/touchend so dismissal never clicks the remote PC.
sidebarRoot?.addEventListener("click", event => {
    if (event.target === sidebarRoot && sidebarExtended) {
        setSidebarExtended(false)
        sidebarComponent?.restoreInputFocus?.()
    }
})
for (const type of ["mousedown", "mouseup", "touchstart", "touchmove", "touchend", "touchcancel"]) {
    sidebarRoot?.addEventListener(type, event => event.stopPropagation())
}

let sidebarComponent: Sidebar | null = null

export type SidebarEdge = "up" | "down" | "left" | "right"
export type SidebarStyle = {
    edge?: SidebarEdge
}

export function setSidebarStyle(style: SidebarStyle) {
    // Default values
    const edge = style.edge ?? "left"

    // Set edge
    sidebarRoot?.classList.remove("sidebar-edge-left", "sidebar-edge-right", "sidebar-edge-up", "sidebar-edge-down")
    sidebarRoot?.classList.add(`sidebar-edge-${edge}`)
}

export function toggleSidebar() {
    setSidebarExtended(!isSidebarExtended())
}
export function setSidebarExtended(extended: boolean) {
    sidebarButton?.setAttribute("aria-expanded", String(extended))
    if (sidebarParent) sidebarParent.inert = !extended
    if (extended == sidebarExtended) {
        return
    }

    if (extended) {
        sidebarRoot?.classList.add("sidebar-show")
    } else {
        sidebarRoot?.classList.remove("sidebar-show")
    }
    sidebarExtended = extended
}
export function isSidebarExtended(): boolean {
    return sidebarExtended
}

export function setSidebar(sidebar: Sidebar | null) {
    if (sidebarParent == null || sidebarRoot == null) {
        showNotification("failed to get sidebar")
        return
    }

    if (sidebarComponent) {
        setSidebarExtended(false)
        // unmount
        sidebarComponent?.unmount(sidebarParent)
        sidebarComponent = null
        sidebarRoot.style.visibility = "hidden"
    }
    if (sidebar) {
        sidebarButton?.setAttribute("aria-label", getTranslations(getCurrentLanguage()).ui.streamControls)
        sidebarButton?.setAttribute("aria-controls", "sidebar-parent")
        // mount
        sidebarComponent = sidebar
        sidebar?.mount(sidebarParent)
        sidebarRoot.style.visibility = "visible"
    }
}

export function getSidebarRoot(): HTMLElement | null {
    return sidebarRoot
}

// initialize defaults
setSidebarStyle({
    edge: "left"
})
setSidebarExtended(false)
setSidebar(null)
