// Keep page coordinates independent of display scale and scroll position.
function point(d,e) {
    return [Math.max(0,Math.min(1,e.nx))*d.width, Math.max(0,Math.min(1,e.ny))*d.height]
}
function rectangle(d,start,end,scale,t) {
    const x=Math.min(start[0],end[0]), y=Math.min(start[1],end[1])
    const r=Math.max(start[0],end[0]), b=Math.max(start[1],end[1])
    if ((r-x)*scale < 4 || (b-y)*scale < 4) return null
    const box=[x,y,r,b]
    const region=[x/d.width,y/d.height,r/d.width,b/d.height]
    const location=d.kind==="sheet" ? d.label+" · "+t("tile")+" "+(d.page+1) : d.label+" "+(d.page+1)
    return {boxes:[box],region,text:t("area"),location:location+" · "+t("area")}
}
function line(d,index) {
    const row=d.lines[index]
    const location=row.number ? d.lineLabel+" "+row.number :
        d.label+" "+(d.page+1)+(d.ocr?" · OCR":"")
    return {text:row.text.trim(),boxes:[row.box],location}
}
function describe(region,t) {
    const [x,y,r,b]=region.map(v=>Math.round(v*10000)/100+"%")
    const column=Math.floor(1.5*(region[0]+region[2]))
    const row=Math.floor(1.5*(region[1]+region[3]))
    return t("pos"+(row*3+column))+" · "+t("coords")+" · x "+x+"–"+r+", y "+y+"–"+b
}

// Use only glyphs whose centres are inside the selection.
function excerpt(d,box) {
    const [x,y,r,b]=box
    const parts=[]
    for (const row of d.lines) {
        const [left,top,right,bottom]=row.box
        if (right<x || left>r || bottom<y || top>b) continue
        if (d.kind==="sheet") {
            if ((left+right)/2>=x && (left+right)/2<=r && (top+bottom)/2>=y && (top+bottom)/2<=b && row.text)
                parts.push(row.name+" = "+row.text)
            continue
        }
        const mid=row.axis ? (left+right)/2 : (top+bottom)/2
        if (mid<(row.axis ? x : y) || mid>(row.axis ? r : b)) continue
        const part=Array.from(row.text).filter((_,i)=>{
            const pos=(row.edges[i]+row.edges[i+1])/2
            return pos>=(row.axis ? y : x) && pos<=(row.axis ? b : r)
        }).join("").trim()
        if (part) parts.push(part)
    }
    return parts.join("\n")
}

function gallery(ctx,local) {
    async function stage(f,entry,chosen,snapshot,t) {
        const response=await local.run(ctx.services.Process,"render",JSON.stringify({
            region:chosen.region,describe:!snapshot,image:entry.src.slice("data:image/png;base64,".length)
        }),15,"--crop")
        if (!response.ok) throw new Error("crop")
        const result=JSON.parse(response.stdout)
        if (!snapshot) {
            chosen.excerpt=result.description ? t(result.description) : t("blankArea")
            if (result.color) chosen.excerpt+=". "+t("color")+" "+result.color
            return null
        }
        if (f.pending!==chosen) return null
        if (!result.id || !result.image) throw new Error("crop")
        const upload=await ctx.services.Server.RpcAsync("document-comments","stage",
            {session:f.id,image:result.image,id:result.id},
            {server:"local",directory:f.directory,timeout:10})
        if (!upload.ok || !upload.json?.output?.ok) throw new Error("stage")
        return result.id
    }
    return {stage}
}
module.exports={point,rectangle,line,describe,excerpt,gallery}
