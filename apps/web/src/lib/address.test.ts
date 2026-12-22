import {describe,expect,it} from 'vitest';
import {addressText} from './address';
describe('addressText',()=>{
  it('shows a normal GPS address unchanged',()=>expect(addressText({address:'Rohtak road'})).toBe('Rohtak road'));
  it('labels the last known location with its time',()=>{
    const text=addressText({address:'Rohtak road',address_label:'Last known location',address_at:'2026-10-14T05:00:00Z'});
    expect(text).toMatch(/^Last known location \(.+\): Rohtak road$/);
  });
  it('labels a cell-tower estimate',()=>expect(addressText({address:'Tower road',address_label:'Approx. (cell tower)',address_at:null})).toBe('Approx. (cell tower): Tower road'));
  it('shows Address unavailable when nothing is available, even if a label is left over',()=>{
    expect(addressText({address:null})).toBe('Address unavailable');
    expect(addressText({address:'  ',address_label:'Last known location'})).toBe('Address unavailable');
  });
});