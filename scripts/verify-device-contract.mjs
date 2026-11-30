// Isolated PostgreSQL fixture. Pass a PGlite module and the mobile repo migration as paths.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID, randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
const {PGlite} = await import(pathToFileURL(resolve(process.argv[2])));
const db = new PGlite();
const c=randomUUID(), other=randomUUID(), key=randomUUID(), secret=randomBytes(32).toString('hex');
const info={platform:'android',appVersion:'1.0.1',cameraPermission:'granted',model:'Test'};
const one=async (sql,args=[]) => (await db.query(sql,args)).rows[0];
const tenant=val => one("select set_config('request.headers',$1,false)",[JSON.stringify({'x-company-key':val})]);
const check=(s=secret,i=info) => one('select inspection_device_checkin($1,$2,$3,$4) as v',[key,s,'Worker',JSON.stringify(i)]);
const upload=(r,e,s=secret) => one('select inspection_device_diagnostics($1,$2,$3,$4) as v',[key,s,r,JSON.stringify(e)]);
try {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create table company(id uuid primary key,api_key text,is_active boolean,code text);
    create table worker_directory(company_id uuid,worker_name text);
    create table equipment(company_id uuid,id uuid,name text,line text,current_mold_id uuid,external_code text,
      external_source text,mes_workshop_id text,mes_process text,mes_location text);`);
  await db.query('insert into company values ($1,$2,true),($3,$4,true)',[c,'test-a',other,'test-b']);
  await db.query("insert into worker_directory values ($1,'Worker')",[c]);
  await db.exec(await readFile(process.argv[3],'utf8'));
  await db.exec(await readFile(process.argv[4],'utf8'));
  await db.exec('set role anon');
  await assert.rejects(check(),{code:'42501'});
  await tenant('test-a');
  const {v:first}=await check();
  assert.deepEqual(Object.keys(first).sort(),['diagnosticRequest','installUrl','installValidUntil','installVersion','masterVersion','minVersion']);
  assert.equal(first.installUrl,null);
  assert.equal(first.minVersion,null); assert.equal(first.diagnosticRequest,null);
  await assert.rejects(check('a'.repeat(64)),{code:'42501'});
  await assert.rejects(check(secret,{...info,raw:'x'}),{code:'22023'});
  for (const role of ['authenticated','anon']) {
    await db.exec('reset role; set role '+role);
    await assert.rejects(one('select events from inspection_devices'),{code:'42501'});
    await assert.rejects(one('select * from inspection_device_policy'),{code:'42501'});
    await assert.rejects(one('select * from inspection_verified_install'),{code:'42501'});
    await assert.rejects(one("select inspection_device_record_checkin(null,null,null,'{}')"),{code:'42501'});
    await assert.rejects(one("update inspection_devices set pending=gen_random_uuid()"),{code:'42501'});
  }
  const request=randomUUID(), event={at:new Date().toISOString(),source:'camera',event:'success',code:'qr',appVersion:'1.0.1'};
  await db.exec('reset role');
  await db.query("insert into equipment(company_id,id,name) values ($1,gen_random_uuid(),'test')",[c]);
  await db.exec('set role service_role');
  await assert.rejects(one('select secret_hash from inspection_devices'),{code:'42501'});
  await db.query('update inspection_devices set pending=$1,requested_at=now() where company_id=$2',[request,c]);
  await assert.rejects(db.query("insert into inspection_device_policy values ($1,'android','1.2')",[c]),{code:'23514'});
  await assert.rejects(db.query("insert into inspection_verified_install(company_id) values ($1)",[c]),{code:'42501'});
  const url='https://expo.dev/artifacts/eas/fixtureTest123.apk';
  await db.exec('reset role');
  const attest=(u) => db.query(`insert into inspection_verified_install(company_id,platform,native_version,install_url,native_build,
    artifact_sha256,signer_sha256,verified_at,valid_until)
    values ($1,'android','1.10',$2,'23',repeat('1',64),repeat('2',64),now()-interval '1 minute',now()+interval '1 day')`,[c,u]);
  await assert.rejects(attest('https://other.invalid/fixture.apk'),{code:'23514'});
  await attest(url);
  await db.exec('set role service_role');
  const policy=(tenantId,platform,floor,target) => db.query("insert into inspection_device_policy values ($1,$2,$3,$4)",[tenantId,platform,floor,target]);
  await assert.rejects(policy(c,'android','1.2','1.10'),{code:'23514'}); // Download only.
  await db.exec('reset role; update inspection_verified_install set field_install_verified_at=now(); set role service_role');
  await assert.rejects(policy(other,'android','1.2','1.10'),{code:'23514'});
  await assert.rejects(policy(c,'ios','1.2','1.10'),{code:'23514'});
  await assert.rejects(policy(c,'android','1.11','1.10'),{code:'23514'});
  await policy(c,'android','1.2','1.10');
  await db.exec('reset role; set role anon');
  const {v:next}=await check();
  assert.notEqual(next.masterVersion,first.masterVersion); assert.equal(next.diagnosticRequest,request); assert.equal(next.minVersion,'1.2');
  assert.equal(next.installUrl,url); assert.equal(next.installVersion,'1.10'); assert.ok(next.installValidUntil);
  assert.equal((await check(secret,{...info,appVersion:null})).v.minVersion,null);
  await tenant('test-b');
  assert.equal((await check()).v.diagnosticRequest,null);
  await assert.rejects(upload(request,[event]),{code:'42501'});
  await tenant('test-a');
  await assert.rejects(upload(randomUUID(),[event]),{code:'42501'});
  await assert.rejects(upload(request,[event],'a'.repeat(64)),{code:'42501'});
  for (const invalid of [[{...event,raw:'unapproved'}],[{...event,code:'free text'}],[{...event,at:'2020-01-01T00:00:00Z'}],Array(41).fill(event),[null]]) {
    await assert.rejects(upload(request,invalid),{code:'22023'});
  }
  assert.equal((await upload(request,[event])).v.ok,true);
  await assert.rejects(upload(request,[event]),{code:'42501'});
  assert.equal((await check()).v.diagnosticRequest,null);
  await db.exec('reset role; set role service_role');
  assert.deepEqual((await one('select events from inspection_devices where company_id=$1',[c])).events,[event]);
  await db.exec("reset role; update inspection_verified_install set verified_at=now()-interval '2 days',field_install_verified_at=now()-interval '25 hours',valid_until=now()-interval '1 day'; set role anon");
  const expired=(await check()).v;
  assert.equal(expired.minVersion,null); assert.equal(expired.installVersion,null); assert.equal(expired.installUrl,null);
  await db.exec('reset role; set role service_role');
  await assert.rejects(db.query("update inspection_device_policy set min_version='1.0' where company_id=$1",[c]),{code:'23514'});
  await db.query('update inspection_device_policy set min_version=null,install_version=null where company_id=$1',[c]);
  console.log('PASS: tenant, credentials, RLS/ACL, master revision, platform minimum, bounded event validation, single-use fulfillment.');
} finally {await db.close();}
