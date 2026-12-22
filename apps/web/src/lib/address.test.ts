import {describe,expect,it} from 'vitest';
import {addressCaption,addressText} from './address';
describe('addressText',()=>{
  it('is the plain street address for every source',()=>{
    expect(addressText({address:'Rohtak road'})).toBe('Rohtak road');
    expect(addressText({address:'Rohtak road',address_label:'Last known location',address_at:'2026-10-14T05:00:00Z'})).toBe('Rohtak road');
    expect(addressText({address:'Tower road',address_label:'Approx. (cell tower)'})).toBe('Tower road');
  });
  it('shows Address unavailable when nothing is available, even if a label is left over',()=>{
    expect(addressText({address:null})).toBe('Address unavailable');
    expect(addressText({address:'  ',address_label:'Last known location'})).toBe('Address unavailable');
  });
});
describe('addressCaption',()=>{
  it('has no caption for a normal GPS address',()=>expect(addressCaption({address:'Rohtak road'})).toBeNull());
  it('labels the last known location with a short date and time',()=>expect(addressCaption({address:'Rohtak road',address_label:'Last known location',address_at:'2026-10-14T05:00:00Z'})).toMatch(/^Last known location · .+/));
  it('labels a cell-tower estimate',()=>expect(addressCaption({address:'Tower road',address_label:'Approx. (cell tower)',address_at:null})).toBe('Approx. (cell tower)'));
  it('has no caption without an address',()=>expect(addressCaption({address:null,address_label:'Last known location'})).toBeNull());
});