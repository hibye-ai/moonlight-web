import { Component, FetchComponent } from "./index.js"
import { ListComponent, ListComponentInit } from "./list.js"

export abstract class FetchListComponent<Data, T extends Component> implements FetchComponent<Data>, Component {
    protected list: ListComponent<T>

    constructor(listInit?: ListComponentInit) {
        this.list = new ListComponent<T>([], listInit)
    }

    protected abstract updateComponentData(component: T, data: Data): void

    protected abstract getComponentDataId(component: T): number
    protected abstract getDataId(data: Data): number

    abstract forceFetch(forceServerRefresh?: boolean): Promise<void>

    updateCache(cache: Array<Data>) {
        const pending = new Map<number, Data>()
        for (const data of cache) {
            const id = this.getDataId(data)
            if (!pending.has(id)) pending.set(id, data)
        }

        this.list.batch(() => {
            const existing = this.list.get()
            for (let index = existing.length - 1; index >= 0; index--) {
                const component = existing[index]
                const id = this.getComponentDataId(component)
                if (pending.has(id)) {
                    this.updateComponentData(component, pending.get(id)!)
                    pending.delete(id)
                } else {
                    this.removeList(index)
                }
            }
            for (const [id, data] of pending) this.insertList(id, data)
        })
    }

    protected abstract insertList(dataId: number, data: Data): void
    protected removeList(listIndex: number) {
        this.list.remove(listIndex)
    }

    mount(parent: Element): void {
        this.list.mount(parent)
    }
    unmount(parent: Element): void {
        this.list.unmount(parent)
    }
}