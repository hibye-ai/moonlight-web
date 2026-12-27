import { DetailedHost, DetailedUser, UndetailedHost } from "../../api_bindings.js"
import { Api, apiGetHosts, apiGetUser } from "../../api.js"
import { ComponentEvent } from "../index.js"
import { Host, HostEventListener } from "./index.js"
import { FetchListComponent } from "../fetch_list.js"

export class HostList extends FetchListComponent<DetailedHost | UndetailedHost, Host> {
    private api: Api
    private user: DetailedUser | null = null
    private loading: Promise<void> | null = null
    private updatingList = false

    private eventTarget = new EventTarget()

    constructor(api: Api) {
        super({
            listClasses: ["host-list"],
            elementLiClasses: ["animated-list-element", "host-element"]
        })

        this.api = api
    }

    forceFetch(): Promise<void> {
        if (!this.loading) {
            this.loading = this.loadHosts().finally(() => { this.loading = null })
        }
        return this.loading
    }

    private async loadHosts() {
        const [hosts, user] = await Promise.all([apiGetHosts(this.api), apiGetUser(this.api)])
        this.user = user
        this.updatingList = true
        try {
            this.updateCache(hosts.response.hosts)
        } finally {
            this.updatingList = false
        }
        for (const host of this.list.get()) {
            host.setLoading(true)
        }
        this.eventTarget.dispatchEvent(new Event("ml-hostschanged"))

        try {
            let update
            while (update = await hosts.next()) {
                const host = this.getHost(update.host_id)
                if (host) {
                    this.updateComponentData(host, update)
                }
            }
        } finally {
            for (const host of this.list.get()) {
                host.setLoading(false)
            }
            this.eventTarget.dispatchEvent(new Event("ml-hostschanged"))
        }
    }

    protected updateComponentData(component: Host, data: DetailedHost | UndetailedHost): void {
        component.updateCache(data, this.user)
    }
    protected getComponentDataId(component: Host): number {
        return component.getHostId()
    }
    protected getDataId(data: DetailedHost | UndetailedHost): number {
        return data.host_id
    }

    public insertList(dataId: number, data: DetailedHost | UndetailedHost | null): void {
        const newHost = new Host(this.api, dataId, data, this.user)

        this.list.append(newHost)

        newHost.addHostRemoveListener(this.removeHostListener)
        newHost.addHostOpenListener(this.onHostOpenEvent)
        if (!this.updatingList) this.eventTarget.dispatchEvent(new Event("ml-hostschanged"))
    }
    public removeList(listIndex: number): void {
        const hostComponent = this.list.remove(listIndex)

        if (!hostComponent) return
        hostComponent.removeHostOpenListener(this.onHostOpenEvent)
        hostComponent.removeHostRemoveListener(this.removeHostListener)
        if (!this.updatingList) this.eventTarget.dispatchEvent(new Event("ml-hostschanged"))
    }

    private readonly removeHostListener = (event: ComponentEvent<Host>) => {
        const listIndex = this.list.get().indexOf(event.component)

        this.removeList(listIndex)
    }

    addHostsChangedListener(listener: () => void) {
        this.eventTarget.addEventListener("ml-hostschanged", listener)
    }
    getHosts(): readonly Host[] {
        return this.list.get()
    }

    getHost(hostId: number): Host | undefined {
        return this.list.get().find(host => host.getHostId() == hostId)
    }

    private readonly onHostOpenEvent = (event: ComponentEvent<Host>) => {
        this.eventTarget.dispatchEvent(new ComponentEvent("ml-hostopen", event.component))
    }

    addHostOpenListener(listener: HostEventListener, options?: EventListenerOptions) {
        this.eventTarget.addEventListener("ml-hostopen", listener as EventListenerOrEventListenerObject, options)
    }
    removeHostOpenListener(listener: HostEventListener, options?: EventListenerOptions) {
        this.eventTarget.removeEventListener("ml-hostopen", listener as EventListenerOrEventListenerObject, options)
    }

    mount(parent: Element): void {
        this.list.mount(parent)
    }
    unmount(parent: Element): void {
        this.list.unmount(parent)
    }
}