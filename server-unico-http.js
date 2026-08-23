const http = require('http');

const MERCADO_PAGO_TOKEN = process.env.MERCADO_PAGO_TOKEN;
const ASAAS_TOKEN = process.env.ASAAS_API_TOKEN;
const ASAAS_BASE_URL = 'https://api.asaas.com/v3';

if (!MERCADO_PAGO_TOKEN) console.error('❌ ERRO: Token MERCADO_PAGO_TOKEN não configurado!');
else console.log('✅ Token MP carregado!');
if (!ASAAS_TOKEN) console.error('❌ ERRO: Configure ASAAS_API_TOKEN!');
else console.log('✅ Servidor Asaas carregado com sucesso!');

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  // ping pro cron-job.org a cada 13min
  if (req.method === 'GET' && req.url === '/ping') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('Estou acordado!');
    return;
  }

  // ===== MERCADO PAGO - GET /status/:id =====
  if (req.method === 'GET' && req.url.startsWith('/status/')) {
    const paymentId = req.url.split('/status/')[1].split('?')[0];
    try {
      const response = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
        headers: { 'Authorization': `Bearer ${MERCADO_PAGO_TOKEN}`, 'Content-Type': 'application/json' }
      });
      const data = await response.json();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: data.id, status: data.status, status_detail: data.status_detail, transaction_amount: data.transaction_amount, payment_method_id: data.payment_method_id, date_created: data.date_created, date_of_expiration: data.date_of_expiration }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Erro ao consultar status' }));
    }
    return;
  }

  // ===== ASAAS - GET /consultar-chave?chave=... =====
  if (req.method === 'GET' && req.url.startsWith('/consultar-chave')) {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const chave = url.searchParams.get('chave');
    if (!chave) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ sucesso: false, erro: 'Chave é obrigatória' })); return; }
    function tiposCandidatos(c) {
      const limpa = c.replace(/[\s.-]/g, '');
      if (limpa.includes('@')) return ['EMAIL'];
      if (/^[0-9]+$/.test(limpa)) { const n=limpa.length; if(n===11) return ['CPF','PHONE']; if(n===14) return ['CNPJ']; if(n===13) return ['PHONE','CNPJ']; return ['PHONE']; }
      return ['EVP'];
    }
    (async () => {
      try {
        let resposta=null, dados=null;
        const tentar=[...new Set([...tiposCandidatos(chave),'CPF','CNPJ','PHONE','EMAIL','EVP'])];
        for(const tipo of tentar){
          resposta=await fetch(`${ASAAS_BASE_URL}/pix/addressKeys/external?type=${tipo}&key=${encodeURIComponent(chave)}`,{ headers:{'access_token': ASAAS_TOKEN}});
          dados=await resposta.json();
          if(resposta.ok){ dados.tipoDetectado=tipo; break; }
        }
        if(!resposta.ok) return res.end(JSON.stringify({ sucesso:false, erro: dados.errors?.[0]?.description || 'Chave não encontrada ou inválida' }));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ sucesso:true, key:dados.key, tipoDetectado:dados.tipoDetectado, owner:dados.owner, financialInstitution:dados.financialInstitution, ispbName:dados.ispbName }));
      } catch(erro){ res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ sucesso:false, erro:erro.message })); }
    })();
    return;
  }

  // ===== ASAAS - POST /validar-saque =====
  if (req.method === 'POST' && req.url === '/validar-saque') {
    let corpo=''; req.on('data',p=>corpo+=p); req.on('end', async()=>{
      try{ const dados=JSON.parse(corpo); console.log('📩 Asaas pedir autorização ID:', dados.transfer?.id); res.writeHead(200,{'Content-Type':'application/json'}); res.end('{"status":"APPROVED"}'); console.log('✅ APROVADO'); }catch(e){ res.writeHead(200,{'Content-Type':'application/json'}); res.end('{"status":"REFUSED"}'); }
    }); return;
  }

  // ===== ASAAS - GET /saldo-asaas =====
  if (req.method === 'GET' && req.url === '/saldo-asaas') {
    (async()=>{
      try{
        const resposta=await fetch(`${ASAAS_BASE_URL}/finance/balance`,{ headers:{'access_token':ASAAS_TOKEN,'User-Agent':'CupEdition/1.0.0','Content-Type':'application/json'}});
        const texto=await resposta.text(); let dados; try{dados=JSON.parse(texto)}catch{dados={raw:texto}}; dados.statusHttp=resposta.status;
        res.writeHead(resposta.ok?200:resposta.status,{'Content-Type':'application/json'}); res.end(JSON.stringify(dados));
      }catch(e){ res.writeHead(500,{'Content-Type':'application/json'}); res.end(JSON.stringify({erro:e.message})); }
    })(); return;
  }

  // ===== ASAAS - POST /enviar-pix  E  MERCADO PAGO - POST /  (mesmo método, diferencia pelo body) =====
  if (req.method === 'POST' && (req.url === '/enviar-pix' || req.url === '/')) {
    // Se for /enviar-pix é Asaas, se for / é Mercado Pago - decide pelo body
    let body=''; req.on('data',c=>body+=c); req.on('end', async()=>{
      try{
        const dados=JSON.parse(body);
        // Asaas tem {valor, chavePix}
        if(dados.valor!==undefined && dados.chavePix!==undefined){
          const {valor,chavePix}=dados;
          if(!valor||!chavePix) throw new Error('Valor e chave são obrigatórios');
          const resposta=await fetch(`${ASAAS_BASE_URL}/transfers`,{ method:'POST', headers:{'access_token':ASAAS_TOKEN,'Content-Type':'application/json'}, body:JSON.stringify({value:Number(valor),pixAddressKey:chavePix,operationType:'PIX'})});
          const dadosCompletos=await resposta.json();
          if(!resposta.ok) return res.end(JSON.stringify({sucesso:false,erro:dadosCompletos.errors?.[0]?.description||'Erro ao processar'}));
          res.writeHead(200,{'Content-Type':'application/json'}); res.end(JSON.stringify({sucesso:true,dados:dadosCompletos})); return;
        }
        // Mercado Pago tem {nome, valor}
        const {nome,valor,email,cpf}=dados;
        if(!nome||!valor){ res.writeHead(400,{'Content-Type':'application/json'}); res.end(JSON.stringify({error:'Nome e valor são obrigatórios'})); return; }
        const idempotencyKey=`${Date.now()}-${Math.random().toString(36).substring(2,15)}`;
        const emailPagador=email||'cliente@cupedition.com';
        const cpfLimpo=cpf?cpf.replace(/\D/g,''):'12345678909';
        const dataExpiracao=new Date(); dataExpiracao.setDate(dataExpiracao.getDate()+3);
        const dataExpiracaoFormatada=dataExpiracao.toISOString();
        console.log(`🔄 MP PIX: ${nome} - R$ ${valor} expira ${dataExpiracaoFormatada}`);
        const response=await fetch('https://api.mercadopago.com/v1/payments',{ method:'POST', headers:{'Authorization':`Bearer ${MERCADO_PAGO_TOKEN}`,'Content-Type':'application/json','X-Idempotency-Key':idempotencyKey}, body:JSON.stringify({transaction_amount:parseFloat(valor),description:`Cup Edition - ${nome}`,payment_method_id:'pix',date_of_expiration:dataExpiracaoFormatada,payer:{email:emailPagador,first_name:nome,identification:{type:'CPF',number:cpfLimpo}}})});
        const data=await response.json();
        if(data.point_of_interaction?.transaction_data){
          console.log(`✅ MP PIX ${nome} ID:${data.id}`);
          res.writeHead(200,{'Content-Type':'application/json'}); res.end(JSON.stringify({success:true,id:data.id,status:data.status,status_detail:data.status_detail,qr_code:data.point_of_interaction.transaction_data.qr_code,qr_code_base64:data.point_of_interaction.transaction_data.qr_code_base64,valor:parseFloat(valor),nome,date_created:data.date_created,date_of_expiration:data.date_of_expiration,message:`PIX gerado! Expira em 3 dias (${new Date(data.date_of_expiration).toLocaleString('pt-BR')})`}));
        } else {
          console.log('❌ Erro MP:',JSON.stringify(data));
          res.writeHead(500,{'Content-Type':'application/json'}); res.end(JSON.stringify({success:false,error:data.message||'Erro ao gerar PIX',details:data}));
        }
      }catch(e){ console.log('❌ Erro:',e.message); res.writeHead(500,{'Content-Type':'application/json'}); res.end(JSON.stringify({success:false,error:'Erro interno',details:e.message})); }
    }); return;
  }

  res.writeHead(404,{'Content-Type':'application/json'}); res.end(JSON.stringify({erro:'Rota não encontrada'}));
});

const PORT = process.env.PORT || 10000;
server.listen(PORT,'0.0.0.0',()=> console.log(`✅ Servidor único (MP+Asaas) rodando na porta ${PORT} - /ping a cada 13min`));
