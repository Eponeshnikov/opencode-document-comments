// The native list owns scrolling. Keep rendered pages only around the viewport.
function neighborhood(first, last, count) {
    const start = Math.min(count-1, Math.max(0, first))
    const end = Math.min(count-1, Math.max(start, last))
    const pages = []
    for (let n=start; n<=end; n++) pages.push(n)
    if (end+1<count) pages.push(end+1)
    if (start>0) pages.push(start-1)
    if (end+2<count) pages.push(end+2)
    return pages
}

function reader(request, repaint) {
    function release(f) {
        f.version++
        f.cache = new Map()
        f.jobs = new Set()
        f.wanted = []
    }
    function store(f, data) {
        const src = "data:image/png;base64,"+data.image
        delete data.image
        f.cache.set(data.page,{data,src})
    }
    function pump(f) {
        const version = f.version
        for (const n of f.wanted) {
            if (f.jobs.size >= 2) break
            if (f.jobs.has(n) || f.cache.has(n)) continue
            f.jobs.add(n)
            task.spawn(async () => {
                try {
                    const d = await request(f,n,f.data.sheet || 0)
                    if (version !== f.version || !f.wanted.includes(n)) return
                    if (d.page !== n || d.pages !== f.data.pages || d.revision !== f.data.revision)
                        throw new Error("stale")
                    store(f,d)
                } catch (e) {
                    if (version === f.version) f.cache.set(n,{error:e.message})
                } finally {
                    if (version === f.version) {
                        f.jobs.delete(n)
                        repaint()
                        pump(f)
                    }
                }
            })
        }
    }
    function visible(f, first, last) {
        if (!f.data || !f.cache || !f.data.pages) return
        f.first = first
        f.last = last
        f.wanted = neighborhood(first,last,f.data.pages)
        for (const n of f.cache.keys()) {
            if (f.wanted.includes(n) || n === f.selectedPage) continue
            f.cache.delete(n)
        }
        pump(f)
    }
    return {release,store,visible}
}
module.exports = {neighborhood,reader}
