const express = require('express');
const app = express();
app.use(express.json());
app.use((req,res,next)=>{
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Methods','POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','Content-Type');
  if(req.method==='OPTIONS') return res.status(204).end();
  next();
});

const rotasMP = require('./mercadopago');
const rotasAsaas = require('./asaas-router');

app.use('/mercadopago', rotasMP);
app.use('/asaas', rotasAsaas);
// compatibilidade: SAQUE-PIX.html hoje chama /consultar-chave direto sem /asaas
app.use('/', rotasAsaas);

app.get('/ping', (req,res)=> res.send('Estou acordado!'));

const PORT = process.env.PORT || 3000;
app.listen(PORT, ()=> console.log(`Servidor único rodando na porta ${PORT} - /ping a cada 10min`));
