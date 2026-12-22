const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const Module=require('node:module');
const ts=require('typescript');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');

// Compile only the chart component so the tests work without starting Next.js.
const filename=path.resolve(__dirname,'../app/oik/sales-performance-chart.tsx');
const compiled=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2020}}).outputText;
const mod=new Module(filename,module);
mod.filename=filename;
mod.paths=module.paths;
mod._compile(compiled,filename);
const {default:Chart,availablePerformanceViews,performanceChartRows}=mod.exports;
const metrics={leads:true,opportunities:true,inspections:true};
const make=(id,name,fields={})=>({id,name,role:'field_sales',active:true,leads:0,qualified:0,converted:0,opportunities:0,won:0,wonMinor:0,inspections:0,attended:0,...fields});
const agents=[make('1','Ada',{leads:20,qualified:12,converted:5,wonMinor:15000000,won:2,opportunities:4}),make('2','Bola',{leads:10,qualified:8,converted:4,active:false}),make('3','Chidi')];
const view=id=>availablePerformanceViews(metrics).find(v=>v.id===id);
test('chart views only include the permitted reporting metrics',()=>{
 assert.deepEqual(availablePerformanceViews({leads:false,opportunities:false,inspections:true}).map(v=>v.id),['inspections']);
 assert.deepEqual(availablePerformanceViews({leads:false,opportunities:false,inspections:false}),[]);
});
test('lead bars use one shared maximum without mutating API order',()=>{
 const unordered=[agents[1],agents[0],agents[2]];
 const result=performanceChartRows(unordered,view('leads'));
 assert.deepEqual(result.rows.map(a=>a.name),['Ada','Bola','Chidi']);
 assert.deepEqual(unordered.map(a=>a.name),['Bola','Ada','Chidi']);
 assert.equal(result.maximum,20);
 assert.equal(performanceChartRows([agents[2]],view('leads')).maximum,0);
});
test('conversion handles no leads and sorts by actual rate',()=>{
 const result=performanceChartRows(agents,view('conversion'));
 assert.equal(result.maximum,100);
 assert.deepEqual(result.rows.map(a=>a.name),['Bola','Ada','Chidi']);
 assert.equal(view('conversion').series[0].value(agents[0]),25);
 assert.equal(view('conversion').series[0].value(agents[2]),null);
});
test('won amount uses Nigerian naira from minor currency units',()=>{
 assert.equal(performanceChartRows(agents,view('wonValue')).maximum,15000000);
 assert.match(view('wonValue').format(15000000),/150,000/);
});
test('rendered bars display names, inactive executives, exact values and proportional widths',()=>{
 const html=renderToStaticMarkup(React.createElement(Chart,{agents,metrics}));
 assert.match(html,/Sales executive performance bar chart/);
 assert.match(html,/Ada/);assert.match(html,/Bola/);assert.match(html,/inactive/);
 assert.match(html,/width:100%/);assert.match(html,/width:60%/);assert.match(html,/width:25%/);assert.match(html,/width:0%/);
 assert.match(html,/Converted/);
});
test('restricted and zero activity views render explicit states without inventing values',()=>{
 const denied=renderToStaticMarkup(React.createElement(Chart,{agents,metrics:{leads:false,opportunities:false,inspections:false}}));
 assert.match(denied,/No performance metrics/);
 const zero=renderToStaticMarkup(React.createElement(Chart,{agents:[agents[2]],metrics}));
 assert.match(zero,/No activity recorded/);assert.doesNotMatch(zero,/NaN%|Infinity%/);
 assert.equal(renderToStaticMarkup(React.createElement(Chart,{agents:[],metrics})), '');
});
