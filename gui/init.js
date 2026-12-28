const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const areas = require("./areas")
const selection = require("./selection")
const local = require("./local")

module.exports = plugin.defineWindow((ctx) => {
    const {Layout, Sessions, Workspace, Composer, Process, Toast, Dialog, System} = ctx.services
    const changed = ctx.CreateSignal()
    const files = new Map()
    const editorPool = []
    function createEditors(id) {
        const pair = editorPool.pop() || {editor:ctx.CreateEditor(),note:ctx.CreateEditor()}
        // The readOnly flag disables mouse selection in Rune 1.23. Keep the preview immutable.
        pair.guard = pair.editor.Changed.Connect(value => {
            const state = files.get(id)
            if (state && state.editor === pair.editor && state.original != null && state.original !== value)
                pair.editor.SetText(state.original)
        })
        const escape = key => {
            const f = files.get(id)
            if (key === "Escape" && f?.editor === pair.editor) clear(f)
        }
        pair.noteKey = pair.note.KeyPressed.Connect(escape)
        pair.textKey = pair.editor.KeyPressed.Connect(escape)
        pair.textFocus = pair.editor.FocusChanged.Connect(focused => {
            const f = files.get(id)
            if (focused && f?.editing && f.data?.kind === "text") clear(f)
        })
        return pair
    }
    function close(id) {
        const f = files.get(id)
        if (!f) return
        files.delete(id)
        voice.cancel(f)
        pages.release(f)
        f.guard.Disconnect()
        f.noteKey.Disconnect()
        f.textKey.Disconnect()
        f.textFocus.Disconnect()
        f.note.SetText("")
        f.editor.SetText("")
        editorPool.push({editor:f.editor,note:f.note})
    }
    const panel = "document"
    const redraw = () => changed.Fire()
    const alert = message => Toast.Show({title:message, variant:"error"})
    const icon = (name, label, action, disabled=false) =>
        ui.iconButton({icon:name,label,help:label,size:"small",onPress:action,disabled})
    const muted = text => ui.text(text,{size:12,color:"text-muted",noWrap:true})
    const divider = () => ui.box({h:1,w:"full",fill:"border-weak",shrink:false})
    const current = () => Sessions.Routed()?.id || ""
    const active = () => files.get(current())

    const format = ctx.services.Store.Value("region-format","text")
    format.Changed.Connect(redraw)
    const autoSelect = ctx.services.Store.Value("auto-selection",true)
    autoSelect.Changed.Connect(()=>{
        for (const f of files.values()) f.hover=f.click=null
        redraw()
    })
    const language = ctx.services.Store.Value("language","auto")
    let system = ctx.services.App.Locale().startsWith("ru") ? "ru" : "en"
    const lang = () => language.Get()==="auto" ? system : language.Get()
    const translate = require("./language").translate
    const t = key => translate(lang(),key)
    const voice = require("./voice").dictation(ctx,local,active,redraw,key=>alert(t(key)))
    const gallery = areas.gallery(ctx,local)
    const pages = require("./pages").reader(request,redraw)
    const pick = () => task.spawn(()=>open(null,true))
    const browser = require("./browser").browser(ctx,t,open,render,pick)
    const commentShortcut = "Ctrl+Shift+X"
    let sequence = 0

    // Desktop's file panel keys are file://<workspace path>.
    function visibleFile(id) {
        for (const key of Layout.StoredPanels(id)) {
            if (key.startsWith("file://") && Layout.PanelState(key,id) === "visible")
                return key.slice(7)
        }
        return null
    }


    async function request(f,page,sheet,check=false) {
        const response = await local.run(Process,"render",
            JSON.stringify({path:f.path,root:f.root,page,sheet,check,visual:!!f.visual}),65)
        if (!response.ok) throw new Error(response.timedOut ? "officeTimeout" : "readError")
        const data = JSON.parse(response.stdout)
        if (data.error) throw new Error(data.error)
        return data
    }

    let installing=false
    async function installReaders(f) {
        if (installing) return
        installing=true
        redraw()
        const version=f.version
        try {
            const result=await local.run(Process,"setup_runtime","",240)
            if (!result.ok) throw new Error("setup")
            if (version===f.version) await load(f)
        } catch {
            alert(t("setupFailed"))
        } finally {
            installing=false
            redraw()
        }
    }

    async function load(f,page=0,sheet=0) {
        pages.release(f)
        const version = f.version
        f.key = ++sequence
        f.error = ""
        f.loading = true
        f.data = null
        f.sizes=new Map()
        f.selectedPage = f.anchor = f.chosen = f.hover = f.click = null
        redraw()
        try {
            const data = await request(f,page,sheet)
            if (version !== f.version) return
            if (data.kind === "text") {
                f.original = data.text
                f.editor.SetText(data.text)
                f.editor.SetSelectionUtf16(0,0)
                f.data = data
            } else {
                f.first = f.last = data.page
                f.scroll = 0
                f.data = {kind:data.kind,width:data.width,height:data.height,pages:data.pages,
                    sheet:data.sheet,sheets:data.sheets,revision:data.revision}
                pages.store(f,data)
                pages.visible(f,data.page,data.page)
            }
        } catch(e) {
            if (version === f.version) f.error = e.message || "readError"
        } finally {
            if (version === f.version) {f.loading = false; redraw()}
        }
    }

    function browse(id) {
        if (!id) return pick()
        const f = files.get(id)
        if (f && !Layout.PanelSidebar().opened) Layout.TogglePanelSidebar()
        Layout.OpenPanel(panel,{sessionId:id})
        task.delay(0.06,()=>{if(current()===id)browser.filterFor(id).Focus()})
    }

    async function open(path,choose=false,session=Sessions.Routed(),page=0,sheet=0,agent=false) {
        const id = session?.id || ""
        if (!path && !choose && id) return browse(id)
        if (session && session.serverId !== "local" && !choose) {
            if (agent) throw new Error(t("remote"))
            alert(t("remote"))
            return
        }
        const dir = session?.directory || Composer.Directory()
        if (choose || !path) {
            const result = await Workspace.PickFileAsync({title:t("browse")})
            if (!result?.length || current()!==id || (!id && Composer.Directory()!==dir)) return
            path = result[0]
            choose = true
        }
        if (!path.startsWith("/")) path = dir+"/"+path
        if (agent) {
            try {await request({path,root:dir},0,0,true)}
            catch(e) {throw new Error(t(e.message))}
            if (Sessions.Get(id)?.directory !== dir) throw new Error(t("back"))
        }
        let f = files.get(id)
        if (f?.editing && (f.voice || f.note.Text().trim())) {
            if (agent) throw new Error(t("pending"))
            alert(t("pending"))
            return
        }
        if (!f || path!==f.path || dir!==f.directory || agent || f.error) {
            close(id)
            f = {id,path,directory:dir,root:choose ? null : dir,name:path.split("/").pop(),
                ...createEditors(id),version:0,zoom:1,editing:false}
            files.set(id,f)
            task.spawn(()=>load(f,page,sheet))
        }
        if (id) Layout.OpenPanel(panel,{sessionId:id})
        else Dialog.Open(panel)
        redraw()
        return {page,sheet}
    }

    function getSelection(f) {
        if (f.editing) return f.pending
        if (f.data?.kind === "text") return selection.fromText(f.data.text,f.editor.SelectionUtf16(),t)
        return f.chosen
    }

    function escapePage(f) {
        if (!f.editing && !f.chosen && !f.anchor) f.areaMode=false
        clear(f)
    }
    function clear(f) {
        voice.cancel(f)
        f.selectedPage = f.hover = f.click = null
        f.editing = false
        f.saving = false
        f.pending = null
        f.chosen = null
        f.anchor = null
        f.note.SetText("")
        if (f.data?.kind === "text") {
            const end = f.editor.SelectionUtf16().stop
            f.editor.SetSelectionUtf16(end,end)
        }
        redraw()
    }

    function attach(f, chosen) {
        if (f.voice || f.saving || f.anchor) return
        const snapshot=format.Get()==="png"
        if (chosen?.region && (snapshot || !chosen.excerpt)) {
            f.saving=true
            redraw()
            task.spawn(async()=>{
                try {
                    const image=await gallery.stage(f,f.cache.get(f.selectedPage),chosen,snapshot,t)
                    if (f.pending===chosen && active()===f) commit(f,chosen,image)
                } catch(e) {
                    if (f.pending===chosen && active()===f) {
                        if (!snapshot) commit(f,chosen,null)
                        else alert(t(e.message==="crop"?"crop":"unavailable"))
                    }
                } finally {
                    if (f.pending===chosen) {f.saving=false; redraw()}
                }
            })
            return
        }
        commit(f,chosen,null)
    }
    function commit(f,chosen,image) {
        if (!chosen || f !== active() || !Composer.Active() || Composer.Directory() !== f.directory) {
            alert(t("back"))
            return
        }
        const relative = Workspace.Relative(f.path,f.directory)
        const excerpt=chosen.region ? {...chosen,text:image ? t("snapshot") :
            chosen.excerpt || t("blankArea")} : chosen
        const card = selection.note(relative || f.path,excerpt,f.editing ? f.note.Text() : "")
        if (chosen.region) {
            card.text+="\n"+areas.describe(chosen.region,t)
            if (image) card.text+="\nregion-"+image+".png"
        }
        card.href = f.path
        const id = Composer.AttachNote(card)
        if (!id) {
            alert(t("failed"))
            return
        }
        clear(f)
        if (!f.id) { Dialog.Close(); close("") }
        task.defer(() => Composer.Focus())
    }

    function comment(f, chosen) {
        if (!chosen || f.editing) return
        f.pending = chosen
        f.editing = true
        redraw()
        task.delay(0.04, () => { if (active() === f && f.editing) f.note.Focus() })
    }


    function mic(f,chosen) {
        const stop = f.voice === "listening"
        const label = t(stop ? "stop":"dictate")+"   Ctrl+Shift+M"
        return ui.iconButton({icon:stop?"stop":"mic",label,help:label,pressed:stop,
            disabled:!!f.saving || f.voice==="converting" || f.voice==="starting",
            onPress:()=>{
                if (!f.editing) comment(f,chosen)
                task.spawn(()=>voice.toggle(f))
            }})
    }

    function input(f,chosen,width) {
        return ui.row({key:"comment-input",w:width,align:"center",gap:3,px:8,py:6,
            radius:22,border:"border-weak",fill:"bg-base",shadow:"floating"},[
            ui.field({editor:f.note,placeholder:t("input"),variant:"bare",grow:1,shrink:true,minW:0,
                pl:6,keys:["Escape"],onSubmit:()=>attach(f,chosen)}),
            mic(f,chosen),
            ui.iconButton({icon:"arrow-up",variant:"contrast",label:t("add"),help:t("add"),
                disabled:!!f.voice || !!f.saving,onPress:()=>attach(f,chosen)})
        ])
    }

    function pageView(f,width,entry) {
        const d = entry.data
        const scale = f.zoom * (d.kind === "sheet" ? 1 : Math.max(150,width-26)/d.width)
        d.empty=t("empty")
        d.lineLabel=t("line")
        d.linesLabel=t("lines")
        if (d.kind==="page") d.label=t(d.slide?"slide":"page")
        const w = Math.round(d.width*scale), h = Math.round(d.height*scale)
        const point = e => selection.hit(d,e.nx*d.width,e.ny*d.height)
        function hover(p) {
            const index=p && !selection.isBlank(d,p) ? p.index : -1
            if (index<0 && !f.hover) return
            if (f.hover?.page===d.page && f.hover.index===index) return
            f.hover=index<0 ? null : {page:d.page,index}
            redraw()
        }
        function drag(e,finish) {
            if (f.editing) return
            if (!f.anchor) {
                if (!finish && !f.chosen && !e.buttons)
                    hover(autoSelect.Get() && e.inside && !f.areaMode && !e.alt ? point(e) : null)
                return
            }
            if (f.selectedPage!==d.page) return
            const a=f.anchor, end=areas.point(d,e)
            const moved=Math.max(Math.abs(end[0]-a.start[0]),Math.abs(end[1]-a.start[1]))*scale >= 4
            if (a.area) f.chosen=areas.rectangle(d,a.start,end,scale,t)
            else if (!moved && finish && a.auto && d.kind==="page") f.chosen=areas.line(d,a.hit.index)
            else if (moved || finish) f.chosen=selection.select(d,a.hit,point(e))
            else f.chosen=null
            if (finish) {
                f.anchor=null
                if (!f.chosen) { f.selectedPage=null; redraw(); return }
                if (a.area) {
                    f.areaMode=false
                    f.chosen.excerpt=areas.excerpt(d,f.chosen.boxes[0])
                }
                if (a.area || (!moved && a.auto)) { comment(f,f.chosen);return }
            }
            redraw()
        }
        const layer = [ui.surface({
            key:"page-"+d.page,src:entry.src,w,h,fit:"fill",focusable:true,
            cursor:f.areaMode ? "crosshair" : d.kind === "sheet" ? "cell" : "text",
            onPointerDown(e) {
                if (e.button !== "left") return
                const p = point(e)
                if (f.editing) {
                    if (selection.isBlank(d,p)) clear(f)
                    return
                }
                f.hover=null
                f.selectedPage=d.page
                f.chosen=null
                const area=f.areaMode || e.alt || !p || p.distance>0
                const auto=autoSelect.Get()
                f.anchor={start:areas.point(d,e),hit:p,area,auto}
                if (!auto && !area && d.kind==="page") {
                    const last=f.click
                    f.click={page:d.page,index:p.index,offset:p.offset,time:System.Now()}
                    if (last && last.page===d.page && last.index===p.index &&
                        Math.abs(last.offset-p.offset)<2 && f.click.time-last.time<400) {
                        const chars=Array.from(d.lines[p.index].text)
                        let left=p.offset, right=p.offset
                        while (left && chars[left-1].trim()) left--
                        while (right<chars.length && chars[right].trim()) right++
                        f.chosen=selection.select(d,{index:p.index,offset:left},{index:p.index,offset:right})
                        f.anchor=f.click=null
                    }
                } else f.click=null
                redraw()
            },
            onPointerMove(e) { drag(e,false) },
            onPointerUp(e) { drag(e,true) },
            onKeyDown(e) {
                if (e.key === "Escape") escapePage(f)
                if (e.mod && e.key === "c" && f.chosen) System.CopyText(f.chosen.text)
            }
        })]
        const chosen = f.selectedPage===d.page && getSelection(f)
        const preview = !f.anchor && !f.chosen && !f.editing && f.hover?.page===d.page &&
            d.lines[f.hover.index]
        function outline(box,selected) {
            const [x,y,r,b]=box
            const left=x*scale,top=y*scale
            layer.push(ui.box({pin:{left,top},w:(r-x)*scale,h:(b-y)*scale,
                fill:selected?"#2687ff22":"#2687ff0e",radius:2,
                border:selected?"#1984ff":"#419af1cf",borderWidth:selected?1.6:1}))
            if (selected) layer.push(ui.box({pin:{left:Math.max(0,Math.min(w-14,r*scale-7)),
                top:Math.max(0,top-7)},w:14,h:14,radius:7,fill:"#1984ff",border:"#ffffff",borderWidth:1}))
        }
        if (preview) outline(preview.box,false)
        if (chosen) {
            for (const [x,y,r,b] of chosen.boxes) {
                if (chosen.region || (f.editing && chosen.boxes.length===1)) outline([x,y,r,b],true)
                else layer.push(ui.box({pin:{left:x*scale,top:y*scale},w:(r-x)*scale,h:(b-y)*scale,
                    fill:"#3786f95e",radius:1}))
            }

            if (!f.anchor) {
                const box = chosen.boxes[chosen.boxes.length-1]
                const size = Math.min(f.editing ? 390 : 226,w-6)
                const left = Math.max(3,Math.min(w-size-3,(box[0]+box[2])*scale/2-size/2))
                const bottom = box[3]*scale+6
                const top = bottom < h-50 ? bottom : Math.max(2,chosen.boxes[0][1]*scale-54)
                if (f.editing && d.kind!=="sheet") {
                    layer.push(ui.box({pin:{left,top},w:size},[input(f,chosen,size)]))
                } else if (!f.editing) {
                    layer.push(ui.row({pin:{top,left},fill:"bg-base",radius:12,border:"border-weak",
                        shadow:"floating",align:"center",pad:3,gap:2},[
                        ui.button({text:t("comment"),icon:"comment",variant:"ghost",size:"small",
                            help:commentShortcut,onPress:()=>comment(f,chosen)}),
                        mic(f,chosen),
                        icon("outline-quote",t("quote"),()=>attach(f,chosen)),
                        icon("copy",t("copy"),()=>System.CopyText(chosen.text))
                    ]))
                }
            }
        }
        return ui.col({key:"row-"+d.page,w:"full",align:"center",py:6,shrink:false},[
            ui.box({w,h,fill:"#ffffff",shadow:"raised",shrink:false,
                onHover:e=>{if (!e.entered && f.hover?.page===d.page) hover(null)}},layer)
        ])
    }

    function continuous(f,width,height) {
        const d=f.data, revision=f.version, key=f.key
        const scale=f.zoom*(d.kind==="sheet" ? 1 : Math.max(150,width-26)/d.width)
        const estimate=Math.round(scale*d.height)+12
        const viewport=Math.max(100,height-86-(d.kind==="sheet"?36:0))
        const corrections=[]
        let wide=0
        if (!f.sizes) f.sizes=new Map()
        for (const [n,entry] of f.cache) {
            if (entry.data) f.sizes.set(n,[entry.data.width,entry.data.height])
        }
        for (const [n,size] of f.sizes) {
            const ratio=d.kind==="sheet" ? f.zoom : scale*d.width/size[0]
            const delta=Math.round(ratio*size[1])+12-estimate
            if (delta) corrections.push([n,delta])
            wide=Math.max(wide,Math.ceil(size[0]*ratio)+8)
        }
        const top=n=>{
            let y=n*estimate
            for (const [i,delta] of corrections) if (i<n) y+=delta
            return y
        }
        function at(y) {
            let lo=0, hi=d.pages
            while (hi-lo>1) {
                const mid=Math.floor((lo+hi)/2)
                if (top(mid)>y) hi=mid
                else lo=mid
            }
            return lo
        }
        function update(y) {
            if (revision!==f.version || f.key!==key) return
            if (f.hover && y!==f.scroll) {f.hover=null;redraw()}
            f.scroll=Math.max(0,y)
            const a=at(f.scroll), b=at(f.scroll+viewport)
            if (a===f.first && b===f.last) return
            pages.visible(f,a,b)
            redraw()
        }
        const offset=f.scroll || 0
        const first=at(offset), last=at(offset+viewport)
        if (first!==f.first || last!==f.last) task.defer(()=>update(offset))
        const begin=Math.max(0,first-1)
        const end=Math.min(d.pages,last+3)
        const children=[]
        if (begin) children.push(ui.box({key:"before",h:top(begin),shrink:false}))
        for (let n=begin; n<end;n++) {
            const entry=f.cache.get(n)
            children.push(entry?.data ? pageView(f,width,entry) :
                ui.col({key:"row-"+n,w:"full",h:top(n+1)-top(n),center:true,shrink:false},
                    [muted(t(entry?.error || "loadingPage"))]))
        }
        if (end<d.pages) children.push(ui.box({key:"after",h:top(d.pages)-top(end),shrink:false}))
        return ui.col({key:"strip-"+key,w:"full",grow:1,minH:0,shrink:true,scrollY:true,scrollX:wide>width,
            fill:"bg-weak",onPress:f.editing || f.chosen ? ()=>clear(f) : undefined,
            onScroll(e){update(e.y || 0)}},[
                ui.col({w:wide>width ? wide : "full",shrink:false},children)
            ])
    }
    function render(f,width,hidden="",height=700) {
        changed.Version()
        language.Version()
        autoSelect.Version()
        format.Version()
        if (!f) return ui.col({w:"full",h:"full",align:"center",pt:30,gap:12},[
            ui.icon("file-tree",{size:20,color:"text-weak"}),
            ui.text(t("browse"),{size:13,weight:"medium"}),
            ui.text(t("choose"),{size:13,textAlign:"center",color:"text-weak",wrap:true}),
            ui.button({text:t("external"),variant:"ghost",icon:"folder",onPress:pick})
        ])
        const d=f.data
        const ready=d && !f.error && !f.loading
        const page=ready && d.kind!=="text"
        const toolbar=[]
        if (!f.id) toolbar.push(icon("folder",t("external"),pick,f.editing))
        toolbar.push(ui.text(f.name,{size:13,weight:"medium",truncate:true,minW:0,shrink:true,grow:1,help:f.path}))
        if (d?.kind==="text" || f.visual) {
            toolbar.push(icon(f.visual?"file-tree":"area",t(f.visual?"native":"visual"),()=>{
                f.visual=!f.visual
                f.areaMode=false
                task.spawn(()=>load(f))
            },f.loading || f.editing))
        }
        if (page) {
            const automatic=autoSelect.Get() && !f.areaMode
            const label=t(automatic?"autoOff":"autoOn")
            toolbar.push(ui.iconButton({icon:"auto-select",label,help:label,size:"small",
                pressed:automatic,color:automatic?"#2995ff":undefined,
                onPress:()=>{f.areaMode=false;autoSelect.Set(!automatic);redraw()}}))
            toolbar.push(ui.iconButton({icon:"area",label:t("mode"),help:t("mode"),size:"small",
                pressed:!!f.areaMode,color:f.areaMode?"#2995ff":undefined,disabled:f.editing,onPress:()=>{
                    clear(f)
                    f.areaMode=!f.areaMode
                    redraw()
                }}))
            const zoom = n => { f.hover=null; f.zoom=Math.max(.5,Math.min(3,n));redraw() }
            const counter=(f.first+1)+" / "+d.pages
            toolbar.push(muted(counter))
            toolbar.push(icon("minus",t("zoomOut"),()=>zoom(f.zoom-.15)))
            if (width>310) toolbar.push(ui.button({text:Math.round(f.zoom*100)+"%",size:"small",
                variant:"ghost",help:t("reset"),onPress:()=>zoom(1)}))
            toolbar.push(icon("plus",t("zoomIn"),()=>zoom(f.zoom+.15)))
        }
        toolbar.push(icon("refresh",t("refresh"),()=>task.spawn(()=>load(f,0,d?.sheet||0)),f.loading || f.editing))
        if (!f.id) toolbar.push(icon("close",t("close"),()=>{Dialog.Close();close("")}))
        const body=[ui.row({w:"full",h:46,shrink:false,align:"center",gap:3,
            pl:f.id && hidden!=="end"?40:8,pr:hidden==="end"?48:8},toolbar),divider()]
        if (!ready) {
            body.push(ui.col({grow:1,center:true,pad:18,gap:12},[
                ui.text(t(f.error || "loading"),{size:14,color:f.error?"status-danger":"text-muted",wrap:true}),
                f.error==="readers" && ui.button({text:t(installing?"installing":"install"),disabled:installing,
                    onPress:()=>task.spawn(()=>installReaders(f))})
            ]))
        } else {
            f.editor.Version()
            const chosen=getSelection(f)
            if (page) body.push(continuous(f,width,height))
            else {
                // Rune only focuses the editor on a text line. Catch the space below it too.
                body.push(ui.col({grow:1,shrink:true,minH:0,w:"full",
                    onPress:chosen ? ()=>clear(f) : undefined},[
                    ui.field({editor:f.editor,multiline:true,keys:chosen ? ["Escape"] : [],
                        mono:true,lineNumbers:true,grow:1,shrink:true,minH:0,w:"full",variant:"default",pad:12})
                ]))
            }
            if (d.kind==="sheet") body.push(ui.row({w:"full",gap:4,px:6,py:4,scrollX:true,shrink:false},
                d.sheets.map((name,i)=>ui.button({text:name,pressed:d.sheet===i,variant:"ghost",size:"small",
                    disabled:f.editing,onPress:()=>task.spawn(()=>load(f,0,i))}))))
            body.push(divider())
            if (f.editing) {
                const inside = d.kind==="page" && f.selectedPage>=f.first && f.selectedPage<=f.last
                const row=chosen.region ? [formatPicker(f)] : [muted(chosen.location)]
                const summary=chosen.region ? (format.Get()==="png" ? chosen.location :
                    chosen.excerpt || t("blankArea")) : chosen.text
                row.push(ui.text(f.voice ? t(f.voice==="starting"?"listening":f.voice) : summary,
                    {truncate:true,size:12,grow:1,minW:0,shrink:true,color:f.voice?"text-interactive":"text-weak"}))
                if (inside && f.voice) row.push(mic(f,chosen))
                if (inside && (!chosen.region || width>400)) row.push(ui.button({text:t("add"),size:"small",variant:"ghost",disabled:!!f.voice || !!f.saving,
                    onPress:()=>attach(f,chosen)}))
                row.push(icon("close",t("cancel"),()=>clear(f)))
                body.push(ui.row({w:"full",h:38,px:8,align:"center",gap:6,shrink:false},row))
                if (!inside) body.push(ui.col({w:"full",px:10,pb:10,shrink:false},[input(f,chosen,"full")]))
            } else if (chosen && !f.anchor) {
                body.push(ui.row({w:"full",px:8,h:38,align:"center",gap:4,shrink:false},[
                    ui.text(chosen.location,{size:12,grow:1,minW:0,truncate:true,shrink:true}),
                    ui.button({text:t("comment"),size:"small",icon:"comment",variant:"ghost",onPress:()=>comment(f,chosen)}),
                    mic(f,chosen),icon("outline-quote",t("quote"),()=>attach(f,chosen)),
                    icon("close",t("clear"),()=>clear(f))
                ]))
            } else {
                const visible=page && f.cache.get(f.first)?.data
                body.push(ui.row({w:"full",px:10,h:38,align:"center",shrink:false},[
                    muted(page ? t(f.areaMode || !visible?.lines.length ? "areaHint" :
                        d.kind==="sheet"?"cells":visible.ocr?"ocr":autoSelect.Get()?"autoHint":"select") : t("select")+"  ·  "+commentShortcut)
                ]))
            }
        }
        return ui.frame({w:"full",h:"full",minH:0,clip:true,direction:"col",
            keys:f.editing || f.chosen || f.anchor || f.areaMode ? ["Escape"] : [],onKey:()=>escapePage(f)},body)
    }
    const shown = f=>f && (f.id ? Layout.PanelState(panel,f.id)==="visible" : Dialog.IsOpen(panel))
    ctx.AddSlot({id:"annotate",at:"session.panel.end",render(v,p){
        const id=p.sessionId
        if (!id) return null
        const path=visibleFile(id)
        if (path) return icon("comment",t("annotate"),()=>task.spawn(()=>open(path)))
        if (Layout.StoredPanels(id).some(key=>(key==="file:open" || key.startsWith("file:open:")) &&
            Layout.PanelState(key,id)==="visible")) {
            return ui.button({text:t("title"),size:"small",variant:"ghost",icon:"comment",onPress:()=>browse(id)})
        }
        return null
    }})
    ctx.AddDialog({id:panel,size:"x-large",onDismiss(){close("")},render(){return render(files.get(""),840)}})
    function formatPicker(f) {
        return ui.segmented({value:format.Get(),showLabels:true,
            items:[{id:"text",label:t("textOnly")},{id:"png",label:t("snapshot")}],
            onChange:e=>{if (!f?.saving) format.Set(e.value)}})
    }
    ctx.AddSetting({id:"region-format",title:"Selected area · Выделенная область",
        render(){format.Version();return formatPicker(null)}})
    ctx.AddSetting({id:"language",title:"Language · Язык",render(){
        return ui.segmented({value:language.Get(),showLabels:true,
            items:[{id:"auto",label:t("auto")},{id:"en",label:"English"},{id:"ru",label:"Русский"}],
            onChange:e=>language.Set(e.value)})
    }})
    language.Changed.Connect(redraw)
    function register() {
        ctx.AddPanel({id:panel,title:t("title"),icon:"comment",width:800,transient:true,launcher:false,
            description:t("description"),tabTitle(id){changed.Version();return files.get(id)?.name || t("title")},
            render(v,p){changed.Version();return browser.view(p,files.get(p.sessionId))},
            onClose(p){browser.close(p.sessionId);close(p.sessionId)}
        })
        ctx.AddMenuItem({id:"browse",menu:"session.panel",title:t("browse"),description:t("description"),
            icon:"comment",order:31,keybind:"document-comments.open",run:id=>browse(id||current())})
        ctx.AddMenuItem({id:"pick",menu:"composer.add",title:t("title"),icon:"comment",run:()=>browse(current())})
        ctx.AddCommand({id:"open",title:t("browse"),bind:"mod+alt+d",editable:true,
            keywords:"docx xlsx pptx pdf документ comments",slash:{name:"doc",arguments:true},
            run(input){return open(input?.trim().replace(/^["']|["']$/g,"") || visibleFile(current()))}})
        ctx.AddCommand({id:"pdf",title:t("pdf"),slash:{name:"pdf",arguments:true},
            run(input){return open(input?.trim().replace(/^["']|["']$/g,""))}})
        ctx.AddCommand({id:"comment",title:t("selection"),bind:"mod+shift+x",editable:true,
            enabled(){changed.Version();const f=active();return !!shown(f) && !f.editing},
            run(){const f=active();if(!f || f.editing || f.anchor) return false
                const chosen=getSelection(f);if (!chosen) return false
                comment(f,chosen)
            }})
        ctx.AddCommand({id:"dictate",title:t("dictate"),bind:"mod+shift+m",editable:true,
            enabled(){changed.Version();const f=active()
                return !!shown(f) && !!f.editing && (!!f.voice || f.note.Focused())},
            run(){const f=active()
                if (!f?.editing || f.saving || (!f.note.Focused() && !f.voice)) return false
                task.spawn(()=>voice.toggle(f))
            }})
    }
    task.spawn(async()=>{
        try {
            const r=await local.run(Process,"render","",3,"--locale")
            if (r.ok && ["ru","en"].includes(r.stdout.trim())) system=r.stdout.trim()
        } finally {register();redraw()}
    })
    require("./agent").register(ctx,open)
    ctx.Disposing.Connect(()=>{for (const f of files.values()) pages.release(f)})
})
