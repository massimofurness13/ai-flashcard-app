import {beforeEach,it,expect,vi} from 'vitest';
import sharp from 'sharp';
import {ValidationError} from '@fal-ai/client';
const m=vi.hoisted(()=>({subscribe:vi.fn(),upload:vi.fn(),consume:vi.fn(),refund:vi.fn(),vision:vi.fn(),blind:vi.fn(),scene:vi.fn()}));
vi.mock('@fal-ai/client',async original=>({...await original<object>(),fal:{config:vi.fn(),subscribe:m.subscribe}}));
vi.mock('@supabase/supabase-js',()=>({createClient:()=>({storage:{from:()=>({upload:m.upload,getPublicUrl:()=>({data:{publicUrl:'https://storage.test/valid.png'}})})}})}));
vi.mock('@anthropic-ai/sdk',()=>({default:class{messages={create:(params:{tools?:unknown;tool_choice?:{name:string}})=>params.tool_choice?.name==="describe_pixels"?m.blind(params):params.tools?m.vision(params):m.scene(params)};}}));
vi.mock('@/lib/auth',()=>({requireAuth:async()=>({userId:'owner'})}));
vi.mock('@/lib/image-quota',()=>({consumeImageCredit:m.consume,refundImageCredit:m.refund}));
vi.mock('@/lib/validations',async original=>({...await original<object>(),rateLimit:()=>true}));
import {generateAndUploadFromPrompt,generateAndUploadImage} from '@/lib/image-gen';
import {POST} from '@/app/api/images/generate-ai/route';
function verdict(matches:boolean,caption:boolean){
 return {content:[{type:'tool_use',name:'inspect_illustration',input:{observation:'A visible scene.',visible_scene_matches:matches,uses_caption:caption,correction:'Show two friends in conversation.'}}]};
}
const blindView = (writing = "", textFree = true) => ({
  content: [{type: "tool_use", name: "describe_pixels", input: {
    scene: "One backpack strap over the right shoulder. Left shoulder clear.", writing, text_free: textFree,
  }}],
});
let blank:Buffer,valid:Buffer;
beforeEach(async()=>{
 vi.resetAllMocks();vi.stubEnv('FAL_KEY','fixture');vi.stubEnv('ANTHROPIC_API_KEY','fixture');vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://storage.test');vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','fixture');
 m.scene.mockResolvedValue({content:[{type:'text',text:'A phone peeks out beneath a sofa cushion.'}]});
 m.vision.mockResolvedValue(verdict(true,false));
 m.blind.mockResolvedValue(blindView('A caption',false));
 blank=await sharp({create:{width:256,height:256,channels:3,background:'black'}}).png().toBuffer();
 valid=await sharp({create:{width:256,height:256,channels:3,background:'white'}}).composite([{input:Buffer.from('<svg width="256" height="256"><circle cx="128" cy="128" r="60" fill="blue"/></svg>')}]).png().toBuffer();
 m.subscribe.mockResolvedValue({data:{images:[{url:'https://provider.test/image'}]}});m.upload.mockResolvedValue({error:null});m.consume.mockResolvedValue({ok:true,source:'credits',amountUsed:1});m.refund.mockResolvedValue(undefined);
 vi.stubGlobal('fetch',vi.fn().mockImplementation(async()=>new Response(Uint8Array.from(blank))));
});
it.each(['prompt','card'])('retries one black output and uploads only validated replacement for %s generation',async type=>{
 vi.mocked(fetch).mockResolvedValueOnce(new Response(Uint8Array.from(blank))).mockResolvedValueOnce(new Response(Uint8Array.from(valid)));
 const url=type==='prompt'?await generateAndUploadFromPrompt('owner','room'):await generateAndUploadImage('owner','habitación','room');
 expect(url).toContain('valid.png');expect(m.subscribe).toHaveBeenCalledTimes(2);expect(m.upload).toHaveBeenCalledTimes(1);expect(m.upload.mock.calls[0][1].equals(valid)).toBe(true);
});
it.each(['credits','monthly'])('refunds %s balance once when both attempts are blank, never returns or stores a URL',async source=>{
 m.consume.mockResolvedValue({ok:true,source,amountUsed:1});
 const r=await POST(new Request('https://app.test/api/images/generate-ai',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({front:'habitación',tier:'premium'})}));
 expect(r.status).toBe(500);expect((await r.json()).imageUrl).toBeUndefined();expect(m.subscribe).toHaveBeenCalledTimes(2);expect(m.upload).not.toHaveBeenCalled();expect(m.refund).toHaveBeenCalledExactlyOnceWith('owner',source,1,expect.any(Object));
});
it('does not deliver a wrong-meaning image when the corrected attempt is blank',async()=>{
 vi.stubEnv('ANTHROPIC_API_KEY','fixture');m.vision.mockResolvedValueOnce(verdict(false,false));
 vi.mocked(fetch).mockResolvedValueOnce(new Response(Uint8Array.from(valid))).mockResolvedValueOnce(new Response(Uint8Array.from(blank)));
 await expect(generateAndUploadImage('owner','habitación','room')).rejects.toThrow();expect(m.subscribe).toHaveBeenCalledTimes(2);expect(m.upload).not.toHaveBeenCalled();
});
it('shares a two-call ceiling between blank retries and semantic review',async()=>{
 vi.stubEnv('ANTHROPIC_API_KEY','fixture');m.vision.mockResolvedValueOnce(verdict(false,false));
 vi.mocked(fetch).mockResolvedValueOnce(new Response(Uint8Array.from(blank))).mockResolvedValueOnce(new Response(Uint8Array.from(valid)));
 await expect(generateAndUploadImage('owner','habitación','room')).rejects.toThrow();expect(m.subscribe).toHaveBeenCalledTimes(2);expect(m.upload).not.toHaveBeenCalled();
});

it.each([['quick','fal-ai/flux-2'],['premium','fal-ai/flux-2']])('renders the visual scene instead of sending the translation to %s', async (tier, endpoint) => {
 vi.stubEnv('IMAGE_PROMPT_VERSION','v2');
 vi.mocked(fetch).mockResolvedValueOnce(new Response(Uint8Array.from(valid)));
 const response = await POST(new Request('https://app.test/api/images/generate-ai',{method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify({front:'Mi teléfono está debajo del cojín.',back:'My phone is under the cushion.',tier})}));
 expect(response.status).toBe(200);
 expect((await response.json()).tier).toBe("premium");
 expect(m.subscribe).toHaveBeenCalledWith(endpoint,{input:expect.objectContaining({prompt:'A single wordless illustration. A phone peeks out beneath a sofa cushion.'})});
});

it.each(['quick','premium'])('rejects caption-only artwork and refunds the actual %s price', async tier => {
 const amount=1;
 m.consume.mockResolvedValue({ok:true,source:'monthly',amountUsed:amount});
 m.vision.mockResolvedValue(verdict(true,true));
 vi.mocked(fetch).mockImplementation(async()=>new Response(Uint8Array.from(valid)));
 const r=await POST(new Request('https://app.test/api/images/generate-ai',{method:'POST',body:JSON.stringify({front:'Pero te voy a decir una vaina.',back:'But I’m going to tell you something.',tier})}));
 expect(r.status).toBe(500);
 expect(m.subscribe).toHaveBeenCalledTimes(2);
 expect(m.upload).not.toHaveBeenCalled();
 expect(m.refund).toHaveBeenCalledExactlyOnceWith('owner','monthly',amount,expect.any(Object));
});

it.each(['error','malformed','missing'])('never approves or charges for an unverified result (%s)', async mode => {
 if(mode==='error')m.vision.mockRejectedValue(new Error('timeout'));
 if(mode==='malformed')m.vision.mockResolvedValue({content:[]});
 if(mode==='missing')vi.stubEnv('ANTHROPIC_API_KEY','');
 vi.mocked(fetch).mockResolvedValueOnce(new Response(Uint8Array.from(valid)));
 const r=await POST(new Request('https://app.test/api/images/generate-ai',{method:'POST',body:JSON.stringify({front:'habitación',tier:'premium'})}));
 expect(r.status).toBe(500);expect(m.upload).not.toHaveBeenCalled();
 expect(m.subscribe).toHaveBeenCalledTimes(mode==='missing'?0:1);
 expect(m.refund).toHaveBeenCalledExactlyOnceWith('owner','credits',1,expect.any(Object));
});

it('reviews custom artwork against the original card too', async () => {
 m.vision.mockResolvedValueOnce(verdict(false,true));
 vi.mocked(fetch).mockImplementation(async()=>new Response(Uint8Array.from(valid)));
 const r=await POST(new Request('https://app.test/api/images/generate-ai',{method:'POST',body:JSON.stringify({front:'Una vaina',back:'A thing',customPrompt:'Two friends',tier:'premium'})}));
 expect(r.status).toBe(200);expect(m.subscribe).toHaveBeenCalledTimes(2);expect(m.upload).toHaveBeenCalledTimes(1);
 expect(m.vision.mock.calls[0][0].messages[0].content[1].text).toContain('Una vaina');
 expect(m.refund).not.toHaveBeenCalled();
});

const cookingCard = {
  front: 'Me corté mientras estaba cocinando.',
  back: 'I cut myself while I was cooking.',
};

it('uses a first-aid scene for accidents and still checks it against the original card', async () => {
  const scene = 'A cook examines a clean plaster on a finger beside half-chopped vegetables.';
  m.scene.mockResolvedValueOnce({content: [{type: 'text', text: scene}]});
  vi.mocked(fetch).mockResolvedValueOnce(new Response(Uint8Array.from(valid)));
  await generateAndUploadImage('owner', cookingCard.front, cookingCard.back);
  expect(m.scene.mock.calls[0][0].system).toContain('Omit blood, exposed wounds');
  expect(m.subscribe.mock.calls[0][1].input).toMatchObject({
    prompt: 'A single wordless illustration. ' + scene,
    enable_safety_checker: true,
  });
  const check = m.vision.mock.calls[0][0];
  expect(JSON.parse(check.messages[0].content[1].text)).toEqual(cookingCard);
  expect(check.tools[0].input_schema.properties.correction.description).toContain('Omit blood, exposed wounds');
  expect(m.upload).toHaveBeenCalledTimes(1);
});

it.each(['content_policy_violation', 'invalid_size', 'filtered_output'])(
  'explains %s without echoing private input, retrying or charging',
  async type => {
    if (type === 'filtered_output') {
      m.subscribe.mockResolvedValueOnce({data: {has_nsfw_concepts: [true]}});
    } else {
      m.subscribe.mockRejectedValueOnce(new ValidationError({
        status: 422, message: 'Unprocessable Entity',
        body: {detail: [{type, loc: ['body', 'prompt'], input: {prompt: 'private'}}]},
      }));
    }
    const response = await POST(new Request('https://app.test/api/images/generate-ai', {
      method: 'POST', body: JSON.stringify(cookingCard),
    }));
    expect(response.status).toBe(422);
    const {error} = await response.json();
    expect(error).toContain('Your credit was returned.');
    expect(error.includes('safety filter')).toBe(type !== 'invalid_size');
    expect(error).not.toMatch(/private|Unprocessable Entity/);
    expect(m.subscribe).toHaveBeenCalledTimes(1);
    expect(m.upload).not.toHaveBeenCalled();
    expect(m.refund).toHaveBeenCalledExactlyOnceWith('owner', 'credits', 1, expect.any(Object));
  },
);

const backpack = {
  front: "Llevo la mochila sobre un solo hombro.",
  back: "I carry the backpack over one shoulder.",
};
const makePicture = () => POST(new Request("https://app.test/api/images/generate-ai", {
  method: "POST", body: JSON.stringify(backpack),
}));

it("rechecks a false caption rejection without showing the observer either card face", async () => {
  m.vision.mockResolvedValueOnce(verdict(false, true));
  m.blind.mockResolvedValue(blindView());
  vi.mocked(fetch).mockImplementation(async () => new Response(Uint8Array.from(valid)));
  const res = await makePicture();
  expect(res.status).toBe(200);
  const blind = m.blind.mock.calls[0][0];
  expect(blind.messages[0].content).toEqual([m.vision.mock.calls[0][0].messages[0].content[0]]);
  expect(JSON.stringify(blind)).not.toContain(backpack.front);
  expect(JSON.stringify(blind)).not.toContain(backpack.back);
  const comparison = m.vision.mock.calls[1][0].messages[0].content;
  expect(JSON.parse(comparison[0].text).observedScene).toContain("Left shoulder clear");
  expect(JSON.parse(comparison[1].text)).toEqual(backpack);
  expect(m.subscribe).toHaveBeenCalledTimes(1);
  expect(m.consume).toHaveBeenCalledTimes(1);
  expect(m.refund).not.toHaveBeenCalled();
  expect(m.upload).toHaveBeenCalledTimes(1);
});

it("uses the replacement scene alone when both checks reject the first picture", async () => {
  const failed = "A front view with two straps.";
  const fixed = "Rear view showing both shoulders, a single strap on the right.";
  m.scene.mockResolvedValue({content: [{type: "text", text: failed}]});
  const correction = verdict(false, false);
  correction.content[0].input.correction = fixed;
  m.vision.mockResolvedValueOnce(verdict(false, false)).mockResolvedValueOnce(correction);
  m.blind.mockResolvedValue(blindView());
  vi.mocked(fetch).mockImplementation(async () => new Response(Uint8Array.from(valid)));
  expect((await makePicture()).status).toBe(200);
  expect(m.subscribe.mock.calls[1][1].input.prompt).toBe("A single wordless illustration. " + fixed);
  expect(m.blind).toHaveBeenCalledTimes(1);
  expect(m.upload).toHaveBeenCalledTimes(1);
  expect(m.consume).toHaveBeenCalledTimes(1);
});

it.each(["writing", "bubble", "timeout", "missing", "truncated", "mismatch"])(
  "cannot rescue a failed review with an unsafe or incomplete second opinion (%s)", async mode => {
    vi.mocked(fetch).mockImplementation(async () => new Response(Uint8Array.from(valid)));
    m.vision.mockResolvedValue(verdict(false,false));
    if (mode === "writing") m.blind.mockResolvedValue(blindView(backpack.back, true));
    if (mode === "bubble") m.blind.mockResolvedValue(blindView("", false));
    if (mode === "timeout") m.blind.mockRejectedValue(new Error("provider details"));
    if (mode === "missing") m.blind.mockResolvedValue({content: []});
    if (mode === "truncated") m.blind.mockResolvedValue({...blindView(), stop_reason: "max_tokens"});
    if (mode === "mismatch") m.blind.mockResolvedValue(blindView());
    const res = await makePicture();
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("Neither picture passed the quality check. Your credit was returned.");
    expect(m.vision).toHaveBeenCalledTimes(mode === "mismatch" ? 4 : 2);
    expect(m.subscribe).toHaveBeenCalledTimes(2);
    expect(m.upload).not.toHaveBeenCalled();
    expect(m.refund).toHaveBeenCalledTimes(1);
  },
);
