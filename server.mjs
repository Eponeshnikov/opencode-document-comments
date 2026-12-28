// The Desktop composer supports text notes. Resolve only our one-use image markers
// when the user submits a draft. Never read a path supplied in a prompt.
const rpc = {
  id: "document-comments",
  events: {},
  methods: {
    stage: {
      input: {type:"object",additionalProperties:false,required:["session","image","id"],
        properties:{session:{type:"string"},image:{type:"string"},id:{type:"string"}}},
      output: {type:"object",required:["ok"],properties:{ok:{type:"boolean"}}}
    }
  }
}
export default {
  id: "opencode-document-comments",
  async setup(ctx) {
    const images = new Map()
    let size = 0
    function remove(key) {
      size -= images.get(key).image.length
      images.delete(key)
    }
    const registration = await ctx.rpc.register(rpc, {
      async stage({id,session,image}) {
        if (!/^[A-Za-z0-9_-]{16}$/.test(id) || images.has(id) ||
            !image.startsWith("iVBORw0KGgo") || image.length>12*1024*1024) return {ok:false}
        images.set(id,{session,image})
        size+=image.length
        for (const key of images.keys()) {
          if (images.size<=48 && size<=48*1024*1024) break
          remove(key)
        }
        return {ok:true}
      }
    })
    const listener = await ctx.session.hook("prompt", ({sessionID,prompt}) => {
      if (!prompt.text.includes("region-")) return
      prompt.text=prompt.text.replace(/\bregion-([A-Za-z0-9_-]{16})\.png\b/g,(tag,id)=>{
        const item=images.get(id)
        if (!item || (item.session && item.session!==sessionID)) return tag
        const files=prompt.files ??= []
        const name="region-"+(files.length+1)+".png"
        files.push({uri:"data:image/png;base64,"+item.image,name})
        remove(id)
        return name
      })
    })
    return async () => {
      images.clear()
      await listener.dispose()
      await registration.dispose()
    }
  }
}
