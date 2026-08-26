const MERCADO_PAGO_TOKEN = process.env.MERCADO_PAGO_TOKEN;
const ASAAS_TOKEN = process.env.ASAAS_API_TOKEN;
const ASAAS_BASE_URL = 'https://api.asaas.com/v3';
const FIREBASE_DB_URL = process.env.FIREBASE_DB_URL || 'https://sistema-inscricoes-e9241-default-rtdb.firebaseio.com';

if (!MERCADO_PAGO_TOKEN) console.error('❌ ERRO: Token MERCADO_PAGO_TOKEN não configurado!');
else console.log('✅ Token MP carregado!');
if (!ASAAS_TOKEN) console.error('❌ ERRO: Configure ASAAS_API_TOKEN!');
else console.log('✅ Servidor Asaas carregado com sucesso!');

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();

  const url = req.url || '';

  // ===== MERCADO PAGO - GET /status/:id =====
  if (req.method === 'GET' && url.includes('/status/')) {
    const paymentId = url.split('/status/')[1].split('?')[0].split('/')[0];
    try {
      const response = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
        headers: { 'Authorization': `Bearer ${MERCADO_PAGO_TOKEN}`, 'Content-Type': 'application/json' }
      });
      const data = await response.json();
      return res.status(200).json({ id: data.id, status: data.status, status_detail: data.status_detail, transaction_amount: data.transaction_amount, payment_method_id: data.payment_method_id, date_created: data.date_created, date_of_expiration: data.date_of_expiration });
    } catch (e) {
      return res.status(500).json({ error: 'Erro ao consultar status' });
    }
  }

  // ===== ASAAS - GET /consultar-chave?chave=... =====
  if (req.method === 'GET' && url.includes('/consultar-chave')) {
    const fullUrl = new URL(url, `https://${req.headers.host || 'localhost'}`);
    const chave = fullUrl.searchParams.get('chave') || req.query?.chave;
    if (!chave) return res.status(400).json({ sucesso: false, erro: 'Chave é obrigatória' });

    function tiposCandidatos(c) {
      const limpa = c.replace(/[\s.-]/g, '');
      if (limpa.includes('@')) return ['EMAIL'];
      if (/^[0-9]+$/.test(limpa)) { const n=limpa.length; if(n===11) return ['CPF','PHONE']; if(n===14) return ['CNPJ']; if(n===13) return ['PHONE','CNPJ']; return ['PHONE']; }
      return ['EVP'];
    }

    try {
      let resposta=null, dados=null;
      const tentar=[...new Set([...tiposCandidatos(chave),'CPF','CNPJ','PHONE','EMAIL','EVP'])];
      for(const tipo of tentar){
        resposta=await fetch(`${ASAAS_BASE_URL}/pix/addressKeys/external?type=${tipo}&key=${encodeURIComponent(chave)}`,{ headers:{'access_token': ASAAS_TOKEN}});
        dados=await resposta.json();
        if(resposta.ok){ dados.tipoDetectado=tipo; break; }
      }
      if(!resposta.ok) return res.status(200).json({ sucesso:false, erro: dados.errors?.[0]?.description || 'Chave não encontrada ou inválida' });
      return res.status(200).json({ sucesso:true, key:dados.key, tipoDetectado:dados.tipoDetectado, owner:dados.owner, financialInstitution:dados.financialInstitution, ispbName:dados.ispbName });
    } catch(erro){ return res.status(500).json({ sucesso:false, erro:erro.message }); }
  }

  // ===== ASAAS - POST /validar-saque =====
  if (req.method === 'POST' && url.includes('/validar-saque')) {
    try{
      const dados = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      console.log('📩 Asaas pedir autorização ID:', dados.transfer?.id);
      return res.status(200).json({ status: 'APPROVED' });
    }catch(e){ return res.status(200).json({ status: 'REFUSED' }); }
  }

  // ===== ASAAS - GET /saldo-asaas =====
  if (req.method === 'GET' && url.includes('/saldo-asaas')) {
    try{
      const resposta=await fetch(`${ASAAS_BASE_URL}/finance/balance`,{ headers:{'access_token':ASAAS_TOKEN,'User-Agent':'CupEdition/1.0.0','Content-Type':'application/json'}});
      const texto=await resposta.text(); let dados; try{dados=JSON.parse(texto)}catch{dados={raw:texto}}; dados.statusHttp=resposta.status;
      return res.status(resposta.ok?200:resposta.status).json(dados);
    }catch(e){ return res.status(500).json({erro:e.message}); }
  }

  // ===== WEBHOOK MERCADO PAGO - POST /webhook-mp (sem polling) =====
  if (req.method === 'POST' && url.includes('/webhook')) {
    try{
      const raw = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      // MP envia {type:'payment', data:{id:'...'}} ou {action:'payment.created', data:{id}} ou direto {data:{id}}
      const paymentId = String(raw.data?.id || raw.dataId || raw.id || raw.resource?.split('/').pop() || '').trim();
      console.log('Webhook MP:', JSON.stringify(raw).slice(0,400), 'paymentId:', paymentId);
      if(!paymentId) return res.status(200).json({ok:true, msg:'sem paymentId'});
      const mpRes = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, { headers:{'Authorization':`Bearer ${MERCADO_PAGO_TOKEN}`} });
      const mpData = await mpRes.json();
      console.log('MP status:', mpData.status, 'id:', paymentId);
      if(mpData.status !== 'approved') return res.status(200).json({ok:true, status: mpData.status});
      // Atualiza Firebase RTDB via REST
      const fbRes = await fetch(`${FIREBASE_DB_URL}/inscricoes.json`);
      const inscricoes = await fbRes.json() || [];
      let alterado = false;
      const lista = Array.isArray(inscricoes) ? inscricoes : Object.values(inscricoes);
      lista.forEach(insc=>{
        if(insc && insc.pix_data && String(insc.pix_data.payment_id)===String(paymentId) && insc.status!=='aprovado'){
          insc.status='aprovado';
          insc.pagamento_aprovado=true;
          insc.data_pagamento=Date.now();
          insc.data_aprovacao=Date.now();
          alterado=true;
          console.log('Webhook aprovou:', insc.nome);
        }
      });
      if(alterado){
        await fetch(`${FIREBASE_DB_URL}/inscricoes.json`, { method:'PUT', headers:{'Content-Type':'application/json'}, body: JSON.stringify(lista) });
      }
      return res.status(200).json({ok:true, alterado, status: mpData.status});
    }catch(e){ console.error('Webhook erro:', e.message); return res.status(200).json({ok:false, erro:e.message}); }
  }

  // ===== POST /enviar-pix  E  POST /  (Mercado Pago / Asaas) =====
  if (req.method === 'POST' && (url.includes('/enviar-pix') || url === '/' || url === '/api' || url.includes('/api'))) {
    try{
      const dados = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      // Asaas tem {valor, chavePix}
      if(dados.valor!==undefined && dados.chavePix!==undefined){
        const {valor,chavePix}=dados;
        if(!valor||!chavePix) return res.status(400).json({sucesso:false,erro:'Valor e chave são obrigatórios'});
        const resposta=await fetch(`${ASAAS_BASE_URL}/transfers`,{ method:'POST', headers:{'access_token':ASAAS_TOKEN,'Content-Type':'application/json'}, body:JSON.stringify({value:Number(valor),pixAddressKey:chavePix,operationType:'PIX'})});
        const dadosCompletos=await resposta.json();
        if(!resposta.ok) return res.status(200).json({sucesso:false,erro:dadosCompletos.errors?.[0]?.description||'Erro ao processar'});
        return res.status(200).json({sucesso:true,dados:dadosCompletos});
      }
      // Mercado Pago tem {nome, valor}
      const {nome,valor,email,cpf}=dados;
      if(!nome||!valor) return res.status(400).json({error:'Nome e valor são obrigatórios'});
      const idempotencyKey=`${Date.now()}-${Math.random().toString(36).substring(2,15)}`;
      const emailPagador=email||'cliente@cupedition.com';
      const cpfLimpo=cpf?cpf.replace(/\D/g,''):'12345678909';
      const dataExpiracao=new Date(); dataExpiracao.setDate(dataExpiracao.getDate()+3);
      const dataExpiracaoFormatada=dataExpiracao.toISOString();
      console.log(`🔄 MP PIX: ${nome} - R$ ${valor} expira ${dataExpiracaoFormatada}`);
      const response=await fetch('https://api.mercadopago.com/v1/payments',{ method:'POST', headers:{'Authorization':`Bearer ${MERCADO_PAGO_TOKEN}`,'Content-Type':'application/json','X-Idempotency-Key':idempotencyKey}, body:JSON.stringify({transaction_amount:parseFloat(valor),description:`Cup Edition - ${nome}`,payment_method_id:'pix',date_of_expiration:dataExpiracaoFormatada,notification_url:'https://cup-edition-api.vercel.app/webhook-mp',payer:{email:emailPagador,first_name:nome,identification:{type:'CPF',number:cpfLimpo}}})});
      const data=await response.json();
      if(data.point_of_interaction?.transaction_data){
        console.log(`✅ MP PIX ${nome} ID:${data.id}`);
        return res.status(200).json({success:true,id:data.id,status:data.status,status_detail:data.status_detail,qr_code:data.point_of_interaction.transaction_data.qr_code,qr_code_base64:data.point_of_interaction.transaction_data.qr_code_base64,valor:parseFloat(valor),nome,date_created:data.date_created,date_of_expiration:data.date_of_expiration,message:`PIX gerado! Expira em 3 dias (${new Date(data.date_of_expiration).toLocaleString('pt-BR')})`});
      } else {
        console.log('❌ Erro MP:',JSON.stringify(data));
        return res.status(500).json({success:false,error:data.message||'Erro ao gerar PIX',details:data});
      }
    }catch(e){ console.log('❌ Erro:',e.message); return res.status(500).json({success:false,error:'Erro interno',details:e.message}); }
  }

  return res.status(404).json({erro:'Rota não encontrada'});
};
