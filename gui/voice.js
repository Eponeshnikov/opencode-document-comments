// Capture is scoped to the current editor. Never touch the global clipboard or chat prompt.
function base64(bytes,start,end) {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
    let out = ""
    for (let i=start;i<end;i+=3) {
        const a=bytes[i], b=bytes[i+1]||0, c=bytes[i+2]||0
        out+=alphabet[a>>2]+alphabet[((a&3)<<4)|(b>>4)]+
            (i+1<end ? alphabet[((b&15)<<2)|(c>>6)] : "=")+(i+2<end ? alphabet[c&63] : "=")
    }
    return out
}
function dictation(ctx,local,active,redraw,warning) {
    let owner = null
    function cancel(f) {
        if (!f || f !== owner) return
        owner = null
        f.voice = ""
        if (f.capture) f.capture.Cancel()
        if (f.timer) task.cancel(f.timer)
        if (f.watch) task.cancel(f.watch)
        f.watch = f.timer = f.capture = null
        redraw()
    }
    function valid(f,token) {
        return owner === f && f.token === token && f.editing && f === active()
    }
    async function convert(f) {
        f.voice = "converting"
        const token = f.token
        if (f.timer) task.cancel(f.timer)
        if (f.watch) task.cancel(f.watch)
        f.watch = f.timer = null
        redraw()
        const wav = await f.capture.StopAsync()
        if (!valid(f,token)) return
        f.capture = null
        if (!wav || wav.length <= 44) throw new Error("noVoice")
        // A single RunAsync request avoids races with the process stdin writer.
        const chunks = []
        for (let i=0;i<wav.length;i+=24576) {
            chunks.push(base64(wav,i,Math.min(wav.length,i+24576)))
            if (chunks.length%8===0) {
                await task.wait()
                if (!valid(f,token)) return
            }
        }
        const result = await local.run(ctx.services.Process,"voice",chunks.join(""),110)
        if (!valid(f,token)) return
        if (!result.ok) throw new Error("hexError")
        const text = result.stdout.trim()
        if (!text) throw new Error("noVoice")
        const prefix = f.note.Text().slice(0,f.note.SelectionUtf16().start)
        f.note.Insert((prefix && !/\s$/.test(prefix) ? " " : "")+text)
        cancel(f)
        f.note.Focus()
    }
    async function toggle(f) {
        if (!f || !f.editing || f !== active()) return
        if (owner && owner !== f) cancel(owner)
        if (f.voice && f.voice !== "listening") return
        const token = f.voice ? f.token : {}
        try {
            if (f.voice === "listening") return await convert(f)
            f.token = token
            f.voice = "starting"
            owner = f
            redraw()
            const handle = await ctx.services.Audio.StartCaptureAsync({format:"wav",sampleRate:16000,channels:1,maxSeconds:120})
            if (!valid(f,token)) {handle?.Cancel();return}
            if (!handle) throw new Error("microphone")
            f.capture = handle
            f.voice = "listening"
            function watch() {
                if (!valid(f,token) || f.voice!=="listening") return
                const shown = f.id ? ctx.services.Layout.PanelState("document",f.id)==="visible"
                                   : ctx.services.Dialog.IsOpen("document")
                f.watch=null
                if (!shown) cancel(f)
                else f.watch=task.delay(.4,watch)
            }
            f.watch=task.delay(.4,watch)
            f.timer = task.delay(115,()=>{f.timer=null;if(valid(f,token)) task.spawn(()=>toggle(f))})
            redraw()
        } catch(e) {
            if (!valid(f,token)) return
            const key = f.voice === "starting" ? "microphone" : e.message === "noVoice" ? "noVoice" : "hexError"
            cancel(f)
            warning(key)
        }
    }
    ctx.services.Sessions.RoutedChanged.Connect(()=>cancel(owner))
    ctx.Disposing.Connect(()=>cancel(owner))
    return {toggle,cancel}
}
module.exports = {dictation,base64}
