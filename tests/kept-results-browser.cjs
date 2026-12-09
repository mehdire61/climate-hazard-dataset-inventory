// Live NOAA check plus offline reopening. Optional second argument writes the evidence receipt.
const assert=require('node:assert/strict'),fs=require('node:fs'),{chromium}=require('playwright-core');
const base=process.argv[2],out=process.argv[3],receipts={};
async function download(page,label){const [d]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:label,exact:true}).click()]);const bytes=[];for await(const part of await d.createReadStream())bytes.push(part);return Buffer.concat(bytes);}
async function keep(page,note,n){await page.locator('#sc-keep-note').fill(note);await page.locator('#sc-keep-result').click();await page.getByRole('heading',{name:'Kept results ('+n+')',exact:true}).waitFor();}
(async()=>{const b=await chromium.launch({channel:'chrome'});try{
 const pg=await b.newPage();pg.setDefaultTimeout(40000);await pg.goto(base+'#site-check');await pg.getByRole('button',{name:'CO-OPS water level',exact:true}).click();
 await pg.locator('.sc-sample #sc-coops-datum').selectOption('MLLW');
 for(const [i,datum] of ['MSL','MLLW'].entries()){await pg.locator('#sc-coops-datum').selectOption(datum);await pg.locator('#sc-coops-retrieve').click();await pg.locator('.sc-sample .sc-chart').first().waitFor({timeout:90000});await keep(pg,datum+' reference',i+1);}
 await pg.getByText('Share or reopen a project',{exact:true}).click();
 const data=await download(pg,'Download project file'),items=JSON.parse(data).keptResults;
 assert.deepEqual(items.map(x=>Object.fromEntries(x.facts)['Highest quantified value']),['3.501','4.284']);assert.deepEqual(items.map(x=>Object.fromEntries(x.facts)['Datum']),['MSL','MLLW']);assert(items.every(x=>Object.fromEntries(x.facts)['Numeric values']==='480'&&Object.fromEntries(x.facts)['Raw response SHA-256']?.length===64));
 const html=(await download(pg,'Download screening brief (HTML)')).toString(),csv=(await download(pg,'Download screening results (CSV)')).toString();for(const t of ['3.501','4.284'])assert(html.includes(t)&&csv.includes(t));
 await pg.getByRole('button',{name:'Create project link',exact:true}).click();assert(!decodeURIComponent(await pg.getByLabel('Project link',{exact:true}).inputValue()).includes('keptResults'));
 const c=await b.newContext(),fresh=await c.newPage();await fresh.goto(base+'#site-check');await fresh.locator('#sc-start').waitFor();await c.setOffline(true);await fresh.locator('#sc-project-file').setInputFiles({name:'project.json',mimeType:'application/json',buffer:data});await fresh.getByRole('heading',{name:'Kept results (2)'}).waitFor();
 const reopened=JSON.parse(await download(fresh,'Export screening evidence (JSON)'));assert.deepEqual(reopened.keptResults,items);assert.equal(reopened.observationPreview,null);assert.deepEqual(reopened.availability,{});receipts.tides=items;await c.close();
 const intl=await b.newPage();const q={mode:'area',areaName:'Upper Rhine screening box',bufferKm:0,start:'2021-07-11',end:'2021-07-15',geometry:{type:'Polygon',coordinates:[[[7,47],[9,47],[9,49],[7,49],[7,47]]]}};
 const project={schema:'climate-inventory-project/1',query:q,hazard:'precipitation',selectedId:'chirps_v3_daily_sat'};
 await intl.goto(base+'#site-check?project='+encodeURIComponent(JSON.stringify(project)));await intl.getByRole('heading',{name:/CHIRPS.*[Ss][Aa][Tt]/}).last().waitFor();await keep(intl,'Five-day rainfall',1);
 await intl.locator('#sc-dataset-picker').selectOption('chirps_v3_daily_rnl');await intl.getByRole('button',{name:'Open dataset',exact:true}).click();await keep(intl,'Daily allocation',2);
 await intl.getByText('Share or reopen a project',{exact:true}).click();const bytes=await download(intl,'Download project file');const ir=JSON.parse(bytes);
 assert.equal(ir.keptResults.length,2);assert.match(ir.sharedInputs[0],/five-day/);assert(ir.keptResults.every(x=>x.scope.geometrySha256?.length===64));receipts.rhine=ir.keptResults;receipts.relationship=ir.sharedInputs;
 const other=await b.newPage();await other.goto(base+'#site-check');await other.locator('#sc-project-file').setInputFiles({name:'rhine.json',mimeType:'application/json',buffer:bytes});await other.getByRole('heading',{name:'Kept results (2)'}).waitFor();
 if(out)fs.writeFileSync(out,JSON.stringify(receipts,null,2));console.log('Checked both NOAA datums, offline summaries, all three handoffs and two Rhine products.');
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
