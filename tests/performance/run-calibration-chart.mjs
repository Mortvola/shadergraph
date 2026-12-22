import { checkChart } from './calibration-checks.mjs';
import { argv } from 'node:process';
import { writeFile } from 'node:fs/promises';
import { omitFont, runBrowser } from '../browser.mjs';

const report = await runBrowser('tests/performance/calibration-chart.mjs',async ({ evaluate, product }) => ({
  product, ...await evaluate('window.chart()'),
}),[omitFont],'es');
checkChart(report);
await writeFile(argv[2],JSON.stringify(report,null,2)+'\n',{ flag: 'wx' });
