const express = require('express');
const router = express.Router();
const ASAAS_BASE_URL = 'https://api.asaas.com/v3';
const ASAAS_TOKEN = process.env.ASAAS_API_TOKEN;
if (!ASAAS_TOKEN) console.error('❌ ERRO: Configure ASAAS_API_TOKEN!'); else console.log('✅ Asaas carregado!');

// GET /asaas/consultar-chave?chave=...
router.get('/consultar-chave', async (req, res) => {
  const chave = req.query.chave;
  if (!chave) return res.status(400).json({ sucesso:false, erro:'Chave é obrigatória' });
  function tiposCandidatos(c){
    const limpa=c.replace(/[\s.-]/g,'');
    if(limpa.includes('@')) return ['EMAIL'];
    if(/^[0-9]+$/.test(limpa)){
      const n=limpa.length;
      if(n===11) return ['CPF','PHONE'];
      if(n===14) return ['CNPJ'];
      if(n===13) return ['PHONE','CNPJ'];
      return ['PHONE'];
    }
    return ['EVP'];
  }
  try{
    let resposta=null, dados=null;
    const tentar=[...new Set([...tiposCandidatos(chave),'CPF','CNPJ','PHONE','EMAIL','EVP'])];
    for(const tipo of tentar){
      resposta=await fetch(`${ASAAS_BASE_URL}/pix/addressKeys/external?type=${tipo}&key=${encodeURIComponent(chave)}`,{ headers:{'access_token':ASAAS_TOKEN}});
      dados=await resposta.json();
      if(resposta.ok){ dados.tipoDetectado=tipo; break; }
    }
    if(!resposta.ok) return res.json({ sucesso:false, erro: dados.errors?.[0]?.description || 'Chave não encontrada ou inválida' });
    res.json({ sucesso:true, key:dados.key, tipoDetectado:dados.tipoDetectado, owner:dados.owner, financialInstitution:dados.financialInstitution, ispbName:dados.ispbName });
  }catch(e){ res.status(500).json({ sucesso:false, erro:e.message }); }
});

// POST /asaas/validar-saque  -> {status:"APPROVED"}
router.post('/validar-saque', express.json(), (req,res)=>{
  try{ console.log('📩 Asaas pedir autorização ID:', req.body.transfer?.id); res.json({status:"APPROVED"}); console.log('✅ APROVADO'); }catch(e){ res.json({status:"REFUSED"}); }
});

// POST /asaas/enviar-pix  {valor, chavePix}
router.post('/enviar-pix', express.json(), async (req,res)=>{
  try{
    const {valor,chavePix}=req.body;
    if(!valor||!chavePix) throw new Error('Valor e chave são obrigatórios');
    const resposta=await fetch(`${ASAAS_BASE_URL}/transfers`,{ method:'POST', headers:{'access_token':ASAAS_TOKEN,'Content-Type':'application/json'}, body:JSON.stringify({value:Number(valor),pixAddressKey:chavePix,operationType:'PIX'}) });
    const dados=await resposta.json();
    if(!resposta.ok) return res.json({ sucesso:false, erro: dados.errors?.[0]?.description||'Erro ao processar' });
    res.json({ sucesso:true, dados });
  }catch(e){ res.status(400).json({ sucesso:false, erro:e.message }); }
});

// GET /asaas/saldo-asaas
router.get('/saldo-asaas', async (req,res)=>{
  try{
    const resposta=await fetch(`${ASAAS_BASE_URL}/finance/balance`,{ headers:{'access_token':ASAAS_TOKEN,'User-Agent':'CupEdition/1.0.0','Content-Type':'application/json'}});
    const texto=await resposta.text(); let dados; try{dados=JSON.parse(texto)}catch{ dados={raw:texto}}; dados.statusHttp=resposta.status;
    res.status(resposta.ok?200:resposta.status).json(dados);
  }catch(e){ res.status(500).json({erro:e.message}); }
});

module.exports = router;
