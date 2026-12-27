import { Component } from "./index.js"

export type ListComponentInit = {
    listClasses?: string[],
    elementLiClasses?: string[]
    remountIsInsert?: boolean
}

export type ListFilter<T extends Component> = (component: T) => boolean

export class ListComponent<T extends Component> implements Component {

    private readonly unfilteredList: T[]
    private readonly listElement = document.createElement("ul")
    private readonly rows = new Map<T, HTMLLIElement>()
    private readonly liClasses: string[]
    private readonly remountIsInsertTransition: boolean
    private currentFilter: ListFilter<T> = () => true
    private batchDepth = 0

    constructor(list?: T[], init?: ListComponentInit) {
        this.unfilteredList = list ?? []
        this.listElement.classList.add("list-like", ...(init?.listClasses ?? []))
        this.liClasses = init?.elementLiClasses ?? []
        this.remountIsInsertTransition = init?.remountIsInsert ?? true
    }

    // Updating a title can change the active filter even when the IDs are unchanged.
    batch(update: () => void) {
        this.batchDepth++
        try {
            update()
        } finally {
            this.batchDepth--
            this.syncLists()
        }
    }

    setFilter(filter?: ListFilter<T>) {
        this.currentFilter = filter ?? (() => true)
        this.syncLists()
    }

    sort(compare: (a: T, b: T) => number) {
        this.unfilteredList.sort(compare)
        this.syncLists()
    }

    private detach(component: T, row: HTMLLIElement) {
        component.unmount(row)
        this.listElement.removeChild(row)
        this.rows.delete(component)
    }

    private syncLists(animate = true) {
        if (this.batchDepth || !this.listElement.parentNode) return

        const visible = new Set(this.unfilteredList.filter(this.currentFilter))
        for (const [component, row] of this.rows) {
            if (!visible.has(component)) this.detach(component, row)
        }

        const added: HTMLLIElement[] = []
        let index = 0
        for (const component of visible) {
            let row = this.rows.get(component)
            const isNew = !row
            const next = this.listElement.children[index++]
            if (!row) {
                row = document.createElement("li")
                row.classList.add(...this.liClasses)
                this.rows.set(component, row)
                added.push(row)
            }
            if (next !== row) {
                if (next) this.listElement.insertBefore(row, next)
                else this.listElement.appendChild(row)
            }
            if (isNew) component.mount(row)
        }

        if (added.length) {
            const reveal = () => {
                for (const row of added) row.classList.add("list-show")
            }
            if (animate) setTimeout(reveal, 0)
            else reveal()
        }
    }

    insert(index: number, value: T) {
        this.unfilteredList.splice(index, 0, value)
        this.syncLists()
    }

    remove(index: number): T | null {
        if (!Number.isInteger(index) || index < 0 || index >= this.unfilteredList.length) return null
        const [value] = this.unfilteredList.splice(index, 1)
        this.syncLists()
        return value
    }

    append(value: T) {
        this.insert(this.unfilteredList.length, value)
    }

    removeValue(value: T) {
        this.remove(this.unfilteredList.indexOf(value))
    }

    clear() {
        this.unfilteredList.length = 0
        this.syncLists()
    }

    get(): readonly T[] {
        return this.unfilteredList
    }

    mount(parent: Element): void {
        if (this.listElement.parentNode === parent) return
        parent.appendChild(this.listElement)
        this.syncLists(this.remountIsInsertTransition)
    }

    unmount(parent: Element): void {
        if (this.listElement.parentNode !== parent) return
        for (const [component, row] of this.rows) this.detach(component, row)
        parent.removeChild(this.listElement)
    }
}
