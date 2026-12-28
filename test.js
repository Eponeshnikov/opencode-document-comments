const assert = require("node:assert/strict")
const test = require("node:test")
const { hit, select, fromText, note } = require("./gui/selection")
const doc = {kind:"page", label:"Стр.",page:1,lines:[
    {text:"Я😀!",edges:[0,12,24,34],box:[0,0,34,10],axis:0},
    {text:"Юг",edges:[0,12,24],box:[0,15,24,25],axis:0},
]}

test("Выделение справа налево через две строки и символ вне BMP",()=>{
    const result = select(doc,hit(doc,12,22),hit(doc,12,4))
    assert.equal(result.text,"😀!\nЮ")
    assert.equal(result.location,"Стр. 2")
    assert.deepEqual(result.boxes,[[12,0,34,10],[0,15,12,25]])
    assert.equal(select(doc,hit(doc,4,4),hit(doc,4,4)),null)
    assert.equal(hit({lines:[]},1,1),null)
})
test("Диапазон Excel сохраняет координаты, порядок ячеек и формулы",()=>{
    const sheet = {kind:"sheet",label:"Лист 2",lines:["A1","B1","C1","A2","B2","C2"].map((name,i)=>({
        row:Math.floor(i/3),col:i%3,name,text:i===4?"=B1+1":name
    }))}
    const result=select(sheet,{index:4},{index:0})
    assert.equal(result.text,"A1\tB1\nA2\t=B1+1")
    assert.equal(result.location,"Лист 2!A1:B2")
})
test("UTF-16, обратное выделение и перевод строки в конце",()=>{
    const text = "😀\nаб\nвг\n"
    const result=fromText(text,{start:text.length,stop:3})
    assert.equal(result.text,"аб\nвг\n")
    assert.equal(result.location,"Строки 2–3")
    assert.equal(fromText(text,{start:1,stop:1}),null)
    const card = note("путь/текст.txt",result," Уточнить ")
    assert.equal(card.title,"текст.txt · Строки 2–3")
    assert.match(card.text,/^Уточнить\n\n> аб\n> вг/)
    assert.equal(card.href,"путь/текст.txt")
})

test("Лента подгружает только ближайшие страницы, начиная с видимых",()=>{
    const {neighborhood} = require("./gui/pages")
    assert.deepEqual(neighborhood(0,0,1),[0])
    assert.deepEqual(neighborhood(42,43,1000),[42,43,44,41,45])
    assert.deepEqual(neighborhood(8,9,10),[8,9,7])
})
test("Язык комментария и подписи диктовки",()=>{
    const {translate} = require("./gui/language")
    assert.equal(translate("ru","dictate"),"Диктовать с Hex")
    assert.equal(translate("en","dictate"),"Dictate with Hex")
    assert.equal(fromText("one\ntwo",{start:4,stop:7},k=>translate("en",k)).location,"Line 2")
})
test("Передача записи Hex без потерь на границах буфера",()=>{
    const {base64} = require("./gui/voice")
    for (const n of [1,2,3,24575,24576,24577,49154]) {
        const bytes=Buffer.from(Array.from({length:n},(_,i)=>(i*7)%256))
        let encoded=""
        for(let i=0;i<n;i+=24576) encoded+=base64(bytes,i,Math.min(n,i+24576))
        assert.equal(encoded,bytes.toString("base64"))
    }
})
test("Инструмент открывает лист в целевом сеансе и проверяет путь",async()=>{
    let tool
    const session={id:"parent",serverId:"local",directory:"/project"}
    const calls=[]
    require("./gui/agent").register({
        services:{
            Sessions:{Get:id=>id==="parent"?session:null},
            Workspace:{Relative:path=>path.replace(/^\/project\//,"")}
        },
        AddMcpTool:t=>{tool=t}
    },async(...args)=>{calls.push(args);return {sheet:args[4]}})
    const ctx={sessionId:"child",targetSessionId:"parent"}
    assert.equal(tool.name,"open_document")
    const result=await tool.call({path:"/project/data.xlsx",sheet:2},ctx)
    assert.equal(result.sheet,2)
    assert.deepEqual(calls,[["data.xlsx",false,session,0,1,true]])
    for (const path of ["/outside","../test","dir/../test",""]) await assert.rejects(tool.call({path},ctx))
    await assert.rejects(tool.call({path:"data.xlsx",sheet:0},ctx))
    session.serverId="remote"
    await assert.rejects(tool.call({path:"file"},ctx))
    assert.equal(calls.length,1)
})

test("Свободное место отличается от ближайшей строки и от ячейки с данными",()=>{
    const {isBlank} = require("./gui/selection")
    assert.equal(isBlank(doc,hit(doc,14,7)),false)
    assert.equal(isBlank(doc,hit(doc,14,12)),true)
    assert.equal(isBlank(doc,hit(doc,380,500)),true)
    assert.equal(isBlank(doc,null),true)
    const sheet = {kind:"sheet",lines:[
        {box:[10,10,20,20],text:"0"}, {box:[20,10,30,20],text:""}
    ]}
    assert.equal(isBlank(sheet,hit(sheet,12,12)),false)
    assert.equal(isBlank(sheet,hit(sheet,25,12)),true)
})

test("Рамка строится в любом направлении и ограничена краями страницы",()=>{
    const a=require("./gui/areas")
    const page={...doc,width:100,height:200}
    const start=a.point(page,{nx:1.2,ny:0.6}), end=a.point(page,{nx:0.3,ny:-1})
    const part=a.rectangle(page,start,end,1,key=>key)
    assert.deepEqual(part.boxes,[[30,0,100,120]])
    assert.deepEqual(part.region,[0.3,0,1,0.6])
    assert.equal(a.rectangle(page,start,[99,119],1,k=>k),null)
    assert.equal(a.line(page,1).text,"Юг")
    assert.equal(a.excerpt(page,[12,0,24,10]),"😀")
    assert.equal(a.excerpt(page,[1,50,21,80]),"")
    assert.equal(a.excerpt({...doc,kind:"sheet",lines:[{box:[0,0,20,20],name:"A1",text:"0"}]},[1,2,20,20]),"A1 = 0")
})
test("PNG добавляется только к выбранному сообщению и только один раз",async()=>{
    const plugin=(await import("./server.mjs")).default
    let stage,hook
    const handle={dispose:async()=>{}}
    const dispose=await plugin.setup({
        rpc:{register:async(_,h)=>{stage=h.stage;return handle}},
        session:{hook:async(name,cb)=>{assert.equal(name,"prompt");hook=cb;return handle}}
    })
    const id="aBCD1234_-56Ef78", image="iVBORw0KGgoAAA=="
    const tag="region-"+id+".png"
    const send=(sessionID,text)=>{
        const prompt={text,files:[{uri:"file:///example"}]}
        hook({sessionID,prompt})
        return prompt
    }
    assert.equal((await stage({id,session:"test",image})).ok,true)
    assert.equal(send("test","ordinary text").files.length,1)
    assert.equal(send("other",tag).files.length,1)
    const result=send("test",tag)
    assert.equal(result.files[1].uri,"data:image/png;base64,"+image)
    assert.equal(result.text,"region-2.png")
    assert.equal(send("test",tag).files.length,1)
    await dispose()
})

test("The packaged reader starts outside the repository and keeps paths in stdin",async()=>{
    const {execFile}=require("node:child_process")
    const {run}=require("./gui/local")
    const runner={RunAsync({program,args,env,cwd,stdin}){
        assert.equal(cwd,"/")
        assert.equal(args.includes(stdin),false)
        return new Promise((resolve,reject)=>{
            const child=execFile(program,args,{cwd,env:{...process.env,...env},timeout:5000},
                (err,output)=>err ? reject(err) : resolve(output))
            child.stdin.end(stdin)
        })
    }}
    const path=require("node:path").resolve(__dirname,"package.json")
    const result=JSON.parse(await run(runner,"render",JSON.stringify({path}),10))
    assert.equal(JSON.parse(result.text).name,"opencode-document-comments")
})
