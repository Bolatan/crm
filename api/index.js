// CommonJS Vercel function wrapper; dynamically loads the ESM Express application.
const appPromise = import('../server/src/app.js').then((module) => module.default);
module.exports = async (req, res) => {
  const app = await appPromise;
  return app(req, res);
};
