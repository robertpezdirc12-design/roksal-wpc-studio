// Vercel serverless funkcija: stanje AI ponudnikov (brez razkritja ključev).
module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.status(200).json({
    ok: true,
    providers: {
      kado: !!process.env.KADO_API_KEY,
      crow: !!process.env.CROW_API_KEY,
    },
    sanitize: true,
  });
};
