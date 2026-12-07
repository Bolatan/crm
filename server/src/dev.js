// Local development: `npm run dev`
import app from './app.js';

const port = process.env.PORT ?? 4000;
app.listen(port, () => console.log(`CRM API listening on http://localhost:${port}`));
