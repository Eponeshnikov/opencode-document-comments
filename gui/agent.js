function register(ctx, open) {
    const {Sessions, Workspace} = ctx.services
    ctx.AddMcpTool({
        name:"open_document",
        description:"Open a project document directly in the OpenCode Document Comments side panel with continuous scrolling and selectable text. Use for reviewing, annotating or showing Word, PDF, Excel, PowerPoint or text files. Optionally select an Excel sheet. Does not send a message or edit the file.",
        inputSchema:{
            type:"object",additionalProperties:false,required:["path"],
            properties:{
                path:{type:"string",description:"File path inside this session workspace, relative or absolute."},
                sheet:{type:"integer",minimum:1,description:"Visible worksheet number, starting at 1."}
            }
        },
        async call(args,context) {
            const id = context.targetSessionId || context.sessionId
            const s = id && Sessions.Get(id)
            if (!s || s.serverId !== "local" || !s.directory) throw new Error("Local Desktop session required")
            const raw = args.path
            if (typeof raw !== "string" || !raw.trim() || raw.includes("\0") || raw.split("/").includes(".."))
                throw new Error("Expected a file inside the session workspace")
            const path = Workspace.Relative(raw,s.directory)
            if (!path || path.startsWith("/") || path.split("/").includes("..")) throw new Error("Outside the session workspace")
            const sheet = args.sheet ?? 1
            if (!Number.isSafeInteger(sheet) || sheet<1) throw new Error("Expected positive integers")
            const result = await open(path,false,s,0,sheet-1,true)
            if (!result) throw new Error("The document could not be opened")
            return {panel:"Document Comments",path,status:"opening",sheet:/[.]xls[xm]$/i.test(path) ? result.sheet+1 : undefined}
        }
    })
}
module.exports = {register}
