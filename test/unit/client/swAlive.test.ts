import { describe, expect, it } from 'vitest';
import {
  ALIVE_PING,
  ALIVE_PONG,
  answerAlivePings,
  type AliveContainer,
  type AliveMessage,
} from '../../../src/client/lib/swAlive';

function fakeContainer() {
  let listener: ((event: AliveMessage) => void) | undefined;
  const container: AliveContainer = {
    addEventListener: (_type, l) => void (listener = l),
  };
  const send = (data: unknown) => {
    const answers: unknown[] = [];
    listener?.({ data, ports: [{ postMessage: (message) => void answers.push(message) }] });
    return answers;
  };
  return { container, send };
}

describe('answerAlivePings', () => {
  it('answers only after the app has rendered', () => {
    const { container, send } = fakeContainer();
    const markRendered = answerAlivePings(container);
    const early = send({ type: ALIVE_PING });
    expect(early).toEqual([]);
    markRendered();
    // The question that came before the render is answered now.
    expect(early).toEqual([{ type: ALIVE_PONG }]);
    expect(send({ type: ALIVE_PING })).toEqual([{ type: ALIVE_PONG }]);
  });

  it('never answers when the app does not render', () => {
    const { container, send } = fakeContainer();
    answerAlivePings(container);
    expect(send({ type: ALIVE_PING })).toEqual([]);
  });

  it('ignores other messages', () => {
    const { container, send } = fakeContainer();
    answerAlivePings(container)();
    expect(send({ type: 'SKIP_WAITING' })).toEqual([]);
    expect(send('APP_ALIVE_PING')).toEqual([]);
    expect(send(null)).toEqual([]);
  });
});
