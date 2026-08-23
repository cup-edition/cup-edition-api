const express = require('express');
const router = express.Router();

const MERCADO_PAGO_TOKEN = process.env.MERCADO_PAGO_TOKEN;
if (!MERCADO_PAGO_TOKEN) console.error('❌ ERRO: Token MERCADO_PAGO_TOKEN não configurado!'); else console.log('✅ Token MP carregado!');

// GET /mercadopago/status/:paymentId  -> consulta status no Mercado Pago
router.get('/status/:paymentId', async (req, res) => {
  const paymentId = req.params.paymentId;
  try {
    const response = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
      headers: { 'Authorization': `Bearer ${MERCADO_PAGO_TOKEN}`, 'Content-Type': 'application/json' }
    });
    const data = await response.json();
    res.json({ id: data.id, status: data.status, status_detail: data.status_detail, transaction_amount: data.transaction_amount, payment_method_id: data.payment_method_id, date_created: data.date_created, date_of_expiration: data.date_of_expiration });
  } catch (e) {
    res.status(500).json({ error: 'Erro ao consultar status' });
  }
});

// POST /mercadopago/  -> gera PIX 3 dias
router.post('/', async (req, res) => {
  try {
    const { nome, valor, email, cpf } = req.body;
    if (!nome || !valor) return res.status(400).json({ error: 'Nome e valor são obrigatórios' });
    const idempotencyKey = `${Date.now()}-${Math.random().toString(36).substring(2,15)}`;
    const emailPagador = email || 'cliente@cupedition.com';
    const cpfLimpo = cpf ? cpf.replace(/\D/g,'') : '12345678909';
    const dataExpiracao = new Date(); dataExpiracao.setDate(dataExpiracao.getDate()+3);
    const dataExpiracaoFormatada = dataExpiracao.toISOString();
    console.log(`🔄 Gerando PIX MP: ${nome} - R$ ${valor} expira ${dataExpiracaoFormatada}`);
    const response = await fetch('https://api.mercadopago.com/v1/payments', {
      method:'POST',
      headers:{ 'Authorization': `Bearer ${MERCADO_PAGO_TOKEN}`, 'Content-Type':'application/json', 'X-Idempotency-Key': idempotencyKey },
      body: JSON.stringify({
        transaction_amount: parseFloat(valor),
        description: `Cup Edition - ${nome}`,
        payment_method_id: 'pix',
        date_of_expiration: dataExpiracaoFormatada,
        payer:{ email: emailPagador, first_name: nome, identification:{ type:'CPF', number: cpfLimpo } }
      })
    });
    const data = await response.json();
    if (data.point_of_interaction?.transaction_data){
      console.log(`✅ PIX MP gerado ${nome} ID:${data.id}`);
      res.json({ success:true, id:data.id, status:data.status, status_detail:data.status_detail, qr_code:data.point_of_interaction.transaction_data.qr_code, qr_code_base64:data.point_of_interaction.transaction_data.qr_code_base64, valor:parseFloat(valor), nome, date_created:data.date_created, date_of_expiration:data.date_of_expiration, message:`PIX gerado! Expira em 3 dias (${new Date(data.date_of_expiration).toLocaleString('pt-BR')})` });
    } else {
      console.log('❌ Erro MP:', JSON.stringify(data));
      res.status(500).json({ success:false, error:data.message||'Erro ao gerar PIX', details:data });
    }
  } catch(e){
    console.log('❌ Erro interno MP:', e.message);
    res.status(500).json({ success:false, error:'Erro interno', details:e.message });
  }
});

module.exports = router;
