// Locations refer to the unscaled document, independently of zoom and display DPI.
function hit(doc, x, y) {
    let index = -1, distance = Infinity
    for (let i = 0; i < doc.lines.length; i++) {
        const [left, top, right, bottom] = doc.lines[i].box
        const dx = Math.max(left - x, 0, x - right)
        const dy = Math.max(top - y, 0, y - bottom)
        const score = dx * dx + dy * dy * 6
        if (score < distance) {
            index = i
            distance = score
        }
    }
    if (index < 0) return null
    const line = doc.lines[index]
    let offset = 0
    if (line.edges) {
        const value = line.axis ? y : x
        for (let i = 1; i < line.edges.length; i++) {
            if (Math.abs(line.edges[i] - value) < Math.abs(line.edges[offset] - value)) offset = i
        }
    }
    return {index, offset, distance}
}

function isBlank(doc, point) {
    return !point || point.distance > 0 ||
        (doc.kind === "sheet" && !doc.lines[point.index].text.trim())
}

function cells(doc, a, b) {
    const start = doc.lines[a.index], end = doc.lines[b.index]
    const rows = [], boxes = []
    let first, last
    for (const cell of doc.lines) {
        if (cell.row < Math.min(start.row,end.row) || cell.row > Math.max(start.row,end.row) ||
            cell.col < Math.min(start.col,end.col) || cell.col > Math.max(start.col,end.col)) continue
        if (!first) first = cell
        if (!last || last.row !== cell.row) rows.push([])
        rows[rows.length-1].push(cell.text)
        boxes.push(cell.box)
        last = cell
    }
    const address = first.name === last.name ? first.name : first.name + ":" + last.name
    return {text:rows.map(row => row.join("\t")).join("\n") || doc.empty || "(пусто)", boxes, location:doc.label+"!"+address}
}

function select(doc, a, b) {
    if (!a || !b) return null
    if (doc.kind === "sheet") return cells(doc, a, b)
    if (a.index > b.index || (a.index === b.index && a.offset > b.offset)) return select(doc,b,a)
    const parts = [], boxes = []
    for (let i = a.index; i <= b.index; i++) {
        const line = doc.lines[i], axis = line.axis
        const from = i === a.index ? a.offset : 0
        const to = i === b.index ? b.offset : line.edges.length - 1
        if (to <= from) continue
        const box = line.box.slice()
        box[axis] = Math.min(line.edges[from],line.edges[to])
        box[axis+2] = Math.max(line.edges[from],line.edges[to])
        boxes.push(box)
        parts.push(Array.from(line.text).slice(from,to).join(""))
    }
    const text = parts.join("\n").trim()
    if (!text) return null
    if (doc.textPage) {
        const first=doc.lines[a.index].number, last=doc.lines[b.index].number
        return {text,boxes,location:first===last ? doc.lineLabel+" "+first : doc.linesLabel+" "+first+"–"+last}
    }
    return {text, boxes, location:doc.label+" "+(doc.page+1)+(doc.ocr?" · OCR":"")}
}

function fromText(text, range, translate = key => key === 'line' ? 'Строка' : 'Строки') {
    const start = Math.min(range.start,range.stop), end = Math.max(range.start,range.stop)
    const part = text.slice(start,end)
    if (!part.trim()) return null
    const first = text.slice(0,start).split("\n").length
    const last = first + part.replace(/\n$/, "").split("\n").length-1
    return {text:part, boxes:[], location:last === first ? translate("line")+" "+first : translate("lines")+" "+first+"–"+last}
}

function note(path, selection, comment) {
    const quote = "> " + selection.text.replace(/\n/g,"\n> ")
    const name = path.split("/").pop()
    return {
        title:name+" · "+selection.location,
        text:(comment.trim() ? comment.trim()+"\n\n" : "")+quote+"\n\n"+path+" · "+selection.location,
        href:path,
    }
}
module.exports = {hit,isBlank,select,fromText,note}
