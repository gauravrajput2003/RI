import '@testing-library/jest-dom/vitest';
import {cleanup,render,screen} from '@testing-library/react';
import {afterEach,describe,expect,it} from 'vitest';
import {dataDelaySeconds,delayText} from './format';
import {DataDelayNote} from '../features/dashboard/DataDelayNote';
afterEach(cleanup);

describe('delayText',()=>{
  it.each([[5,'5 s'],[59,'59 s'],[60,'1 min'],[125,'2 min'],[3600,'1 h'],[7560,'2 h 6 min'],[-4,'0 s']])('%i seconds -> %s',(seconds,text)=>expect(delayText(seconds)).toBe(text));
});
describe('dataDelaySeconds',()=>{
  const row=(gps:string|null,received:string|null)=>({tracker_timestamp:gps,server_received_at:received});
  it('is the server receive time minus the GPS time, once it is at least 2 minutes',()=>{
    expect(dataDelaySeconds(row('2026-12-26T10:21:29Z','2026-12-26T12:24:33Z'))).toBe(7384);
    expect(dataDelaySeconds(row('2026-12-26T12:00:00Z','2026-12-26T12:02:00Z'))).toBe(120);
  });
  it('is null for normal latency, a clock slightly ahead, or missing times',()=>{
    expect(dataDelaySeconds(row('2026-12-26T12:00:00Z','2026-12-26T12:00:05Z'))).toBeNull();
    expect(dataDelaySeconds(row('2026-12-26T12:00:00Z','2026-12-26T12:01:59Z'))).toBeNull();
    expect(dataDelaySeconds(row('2026-12-26T12:00:12Z','2026-12-26T12:00:00Z'))).toBeNull();
    expect(dataDelaySeconds(row(null,'2026-12-26T12:00:00Z'))).toBeNull();
    expect(dataDelaySeconds(row('bad','2026-12-26T12:00:00Z'))).toBeNull();
  });
});
describe('DataDelayNote',()=>{
  it('tells the viewer when the newest position is old',()=>{
    render(<DataDelayNote vehicle={{tracker_timestamp:'2026-12-26T10:21:29Z',server_received_at:'2026-12-26T12:24:33Z'}}/>);
    expect(screen.getByRole('note')).toHaveTextContent('Data delayed 2 h 3 min');
  });
  it('shows nothing for live data',()=>{
    render(<DataDelayNote vehicle={{tracker_timestamp:'2026-12-26T12:00:00Z',server_received_at:'2026-12-26T12:00:04Z'}}/>);
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });
});