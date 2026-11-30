import assert from 'node:assert/strict';
import test from 'node:test';
import {belowMinimum,validPolicy,workerDeviceRows} from '../lib/inspection/deviceHealth.js';

test('native versions are numeric, never OTA/build versions', () => {
  assert.equal(belowMinimum('1.9','1.10'),true);
  assert.equal(belowMinimum('1.10.0','1.10'),false);
  assert.equal(belowMinimum('1.2','1.1.9'),false);
  assert.equal(belowMinimum('1.0',null),false);
  assert.equal(belowMinimum(null,'1.0'),false);
});
test('minimum requires a matching install target; a checkbox or client URL is not proof', () => {
  assert.equal(validPolicy({platform:'ios',minVersion:'1.0.2'}),false);
  assert.equal(validPolicy({platform:'ios',minVersion:'1.0.2',storeVerified:true}),false);
  assert.equal(validPolicy({platform:'ios',minVersion:'1.2',installVersion:'1.10'}),true);
  assert.equal(validPolicy({platform:'ios',minVersion:'1.10',installVersion:'1.2'}),false);
  assert.equal(validPolicy({platform:'ios',minVersion:'1.0',installVersion:'1.0',installUrl:'x'}),false);
  assert.equal(validPolicy({platform:'ios',minVersion:null,installVersion:null}),true);
  assert.equal(validPolicy({platform:'web',minVersion:null}),false);
  assert.equal(validPolicy({platform:'android',minVersion:'preview',storeVerified:true}),false);
});
test('all installations, workers with no report, and signed-out devices remain visible', () => {
  const result = workerDeviceRows(['A','B'], [{id:'1',worker_name:'A'}, {id:'2',worker_name:'A'}, {id:'3',worker_name:null}]);
  assert.equal(result.length,4);
  assert.deepEqual(result.filter(r=>r.worker_name==='B'),[{worker_name:'B'}]);
});
