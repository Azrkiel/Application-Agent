import test from 'node:test';import assert from 'node:assert/strict';import {resolve,makePrompt,validateProfile} from './core.mjs';
const f=(label,extra={})=>({id:'1',label,value:'',options:[],...extra});
const fact={id:'a',question:'Email',answer:'example@example.test',confirmed:true,scope:'global'};
test('verified alias',()=>assert.equal(resolve(f('Email address'),[fact],'x').status,'verified'));
test('unknown, conflict, scope, existing and sensitive',()=>{assert.equal(resolve(f('Degree'),[fact],'x').status,'unknown');assert.equal(resolve(f('Email'),[fact,{...fact,answer:'other'}],'x').status,'unknown');assert.equal(resolve(f('Email'),[{...fact,scope:'a'}],'b').status,'unknown');assert.equal(resolve(f('Email',{value:'x'}),[fact],'x').status,'existing');assert.equal(resolve(f('SSN'),[fact],'x').status,'manual');});
test('options and limits',()=>{assert.equal(resolve(f('Email',{maxLength:2}),[fact],'x').status,'unknown');assert.equal(resolve(f('Email',{options:[{label:'Other',value:'x'}]}),[fact],'x').status,'unknown');});
test('profile validation',()=>{assert.throws(()=>validateProfile({version:1,facts:[fact,fact],documents:[]}));assert.equal(validateProfile({version:1,facts:[fact],documents:[]}).facts.length,1);});
test('outbound minimization',()=>{const p=makePrompt([f('SSN'),f('Degree')],{facts:[fact,{...fact,id:'private',scope:'other',answer:'private-scope'}],documents:[]},'x','','skill');assert.ok(!p.includes('private-scope'));assert.ok(!p.includes('"label":"SSN"'));});
