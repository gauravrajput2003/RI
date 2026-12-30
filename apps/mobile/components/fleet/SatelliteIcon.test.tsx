import { act, create } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import { SatelliteIcon } from './SatelliteIcon';
vi.mock('react-native', () => ({ View: 'View', Text: 'Text', StyleSheet: { create: (styles: unknown) => styles } }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
it('renders only the count, without font scaling', () => {
  const cases: Array<[number | null, string]> = [[9, '9'], [11, '11'], [null, '\u2014']];
  for (const [count, label] of cases) {
    let renderer: any;
    act(() => { renderer = create(<SatelliteIcon count={count} />); });
    const texts = renderer.root.findAllByType('Text');
    expect(texts).toHaveLength(1);
    expect(texts[0].props.children).toBe(label);
    expect(texts[0].props.allowFontScaling).toBe(false);
  }
});