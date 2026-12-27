const assert = require('node:assert/strict')
const isolatedPage = require('./isolated-page.cjs')

isolatedPage(async page => {
    const stats = await page.evaluate(async () => {
        const {FetchListComponent} = await import('/component/fetch_list.js')
        let mounts = 0, unmounts = 0
        class Cards extends FetchListComponent {
            insertList(id) {
                this.list.append({id, mount(row) { mounts++; row.textContent = id }, unmount() { unmounts++ }})
            }
            getComponentDataId(c) { return c.id }
            getDataId(id) { return id }
            updateComponentData() {}
        }
        const cards = new Cards()
        const ids = Array.from({length: 200}, (_, i) => i)
        cards.mount(document.body)
        cards.updateCache(ids)
        const first = {mounts, unmounts}
        const firstRow = document.querySelector('li')
        cards.list.setFilter(c => c.id % 2 === 0)
        cards.list.setFilter(c => c.id % 2 === 0)
        const filtered = {mounts, unmounts, kept: firstRow === document.querySelector('li')}
        cards.unmount(document.body)
        const fresh = new Cards()
        fresh.mount(document.body)
        fresh.list.setFilter(() => false)
        let error = null
        try { fresh.updateCache([1, 2]) } catch (e) { error = String(e) }
        fresh.list.setFilter()
        await new Promise(resolve => setTimeout(resolve, 10))
        const count = document.querySelectorAll('li.list-show').length
        fresh.list.sort((a, b) => b.id - a.id)
        const sorted = Array.from(document.querySelectorAll('li'), li => li.textContent)
        fresh.updateCache([2, 2, 3])
        const changed = Array.from(document.querySelectorAll('li'), li => li.textContent)
        const invalid = fresh.list.remove(-1) === null && fresh.list.remove(200) === null
        fresh.unmount(document.body)
        return {first, filtered, error, count, invalid, sorted, changed, balanced: mounts === unmounts}
    })
    console.log('List operations', stats)
    assert.deepEqual(stats.first, {mounts: 200, unmounts: 0})
    assert.deepEqual(stats.filtered, {mounts: 200, unmounts: 100, kept: true})
    assert.equal(stats.error, null)
    assert.equal(stats.count, 2)
    assert.deepEqual(stats.sorted, ['2', '1'])
    assert.deepEqual(stats.changed, ['2', '3'])
    assert.ok(stats.invalid && stats.balanced)
}).catch(error => { console.error(error); process.exitCode = 1 })
