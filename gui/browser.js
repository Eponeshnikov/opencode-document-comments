const ui = require("@opencode/ui")

function browser(ctx,t,select,render,choose) {
    const {Workspace,Layout,Sessions} = ctx.services
    const filters = new Map()
    const free = []
    function filterFor(id) {
        if (!filters.has(id)) {
            const editor = free.pop() || ctx.CreateEditor()
            const submit = editor.Submitted.Connect(() => {
                const session = Sessions.Get(id)
                if (!session) return
                const tree = Workspace.OpenTree(session.directory)
                const path = tree.Find(editor.Text())[0]
                if (path) task.spawn(()=>select(path,false,session))
            })
            filters.set(id,{editor,submit})
        }
        return filters.get(id).editor
    }
    function close(id) {
        const pair = filters.get(id)
        if (!pair) return
        pair.submit.Disconnect()
        pair.editor.SetText("")
        free.push(pair.editor)
        filters.delete(id)
    }
    function view(p,f) {
        const id = p.sessionId
        const bar = Layout.PanelSidebar()
        const end = bar.side === "end"
        const opened = bar.opened || !f
        const maxWidth = Math.min(480,Math.max(190,p.width*0.55))
        const width = Math.min(maxWidth,bar.width || 240)
        const sidebar = []
        if (opened) {
            const tree = Workspace.OpenTree(p.directory)
            const editor = filterFor(id)
            editor.Version()
            tree.Version()
            const relative = f && Workspace.Relative(f.path,p.directory)
            sidebar.push(ui.row({w:"full",h:48,pl:end?12:54,pr:end?54:10,align:"center"},[
                ui.text(p.directory.split("/").pop() || "/",{size:13,weight:"medium",truncate:true,grow:1,minW:0,shrink:true}),
                ui.iconButton({icon:"folder",size:"small",label:t("external"),help:t("external"),onPress:choose})
            ]))
            sidebar.push(ui.field({key:"filter",editor,variant:"filter",placeholder:t("filter")}))
            sidebar.push(ui.fileTree({tree,filter:editor.Text(),selectedPath:relative || undefined,
                pt:4,grow:1,minH:0,onSelect(e){
                    const session = Sessions.Get(id)
                    if (e.path && session) task.spawn(()=>select(e.path,false,session))
                }
            }))
        }
        return ui.panelSidebar({id:"documents",locked:!f,maxWidth,minWidth:190},[
            ui.col({w:"full",h:"full"},sidebar),
            ui.col({key:"preview",w:"full",h:"full",minW:0},[
                render(f,Math.max(180,p.width-(opened?width+1:0)),!opened ? bar.side : "",p.height)
            ])
        ])
    }
    return {view,close,filterFor}
}
module.exports = {browser}
