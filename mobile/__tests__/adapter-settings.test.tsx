jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    SafeAreaProvider: ({ children }: { children: import('react').ReactNode }) =>
      React.createElement(View, null, children),
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});

import type { ComponentProps } from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AdapterSettingsModal } from '../src/AdapterSettings';
import type { LibibLibrary } from '../src/libib';

const DOWN = '\u2193';
const UP = '\u2191';

const library: LibibLibrary = {
  id: 9,
  title: 'RPG Test',
  unique_count: 0,
};

async function setup(
  props: Partial<ComponentProps<typeof AdapterSettingsModal>> = {},
) {
  const onClose = jest.fn();
  const onSave = jest.fn();
  await render(
    <AdapterSettingsModal
      library={library}
      selectedIds={['rpg']}
      apiKeys={{}}
      onClose={onClose}
      onSave={onSave}
      {...props}
    />,
  );
  return { onClose, onSave };
}

describe('AdapterSettingsModal', () => {
  it('shows the collection and its enabled adapter order', async () => {
    await setup({ selectedIds: ['tabletop', 'rpg'] });

    expect(screen.getByText('RPG Test')).toBeTruthy();
    expect(screen.getByText('1. Tabletop games')).toBeTruthy();
    expect(screen.getByText('2. RPG books')).toBeTruthy();
    expect(screen.queryByText('Available')).toBeNull();
  });

  it('enables every adapter when the collection has no stored choice', async () => {
    await setup({ selectedIds: [] });

    expect(screen.getByText('1. RPG books')).toBeTruthy();
    expect(screen.getByText('2. Tabletop games')).toBeTruthy();
  });

  it('moves an adapter down and saves the new order', async () => {
    const { onSave } = await setup({ selectedIds: ['tabletop', 'rpg'] });

    await fireEvent.press(screen.getAllByText(DOWN)[0]);
    await fireEvent.press(screen.getByText('Save lookup'));

    expect(onSave).toHaveBeenCalledWith(['rpg', 'tabletop'], {
      bggToken: undefined,
      gameUpcKey: undefined,
    });
  });

  it('does not move the first adapter up or the last down', async () => {
    const { onSave } = await setup({ selectedIds: ['tabletop', 'rpg'] });

    await fireEvent.press(screen.getAllByText(UP)[0]);
    await fireEvent.press(screen.getAllByText(DOWN)[1]);
    await fireEvent.press(screen.getByText('Save lookup'));

    expect(onSave).toHaveBeenCalledWith(['tabletop', 'rpg'], expect.any(Object));
  });

  it('disables an adapter and moves it to the available list', async () => {
    const { onSave } = await setup({ selectedIds: ['rpg', 'tabletop'] });
    const switches = screen.getAllByRole('switch');

    await fireEvent(switches[0], 'valueChange', false);

    expect(screen.getByText('Available')).toBeTruthy();
    expect(screen.getByText('RPG books')).toBeTruthy();
    expect(screen.getByText('1. Tabletop games')).toBeTruthy();

    await fireEvent.press(screen.getByText('Save lookup'));

    expect(onSave).toHaveBeenCalledWith(['tabletop'], {
      bggToken: undefined,
      gameUpcKey: undefined,
    });
  });

  it('can re-enable an available adapter', async () => {
    const { onSave } = await setup({ selectedIds: ['rpg'] });
    const switches = screen.getAllByRole('switch');

    await fireEvent(switches[1], 'valueChange', true);
    await fireEvent.press(screen.getByText('Save lookup'));

    expect(onSave).toHaveBeenCalledWith(['rpg', 'tabletop'], expect.any(Object));
  });

  it('requires at least one enabled adapter', async () => {
    const { onSave } = await setup({ selectedIds: ['rpg'] });

    await fireEvent(screen.getAllByRole('switch')[0], 'valueChange', false);
    await fireEvent.press(screen.getByText('Save lookup'));

    expect(screen.getByText('Enable at least one adapter for this collection.')).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('saves trimmed API keys and omits empty ones', async () => {
    const { onSave } = await setup({ selectedIds: ['rpg'] });

    await fireEvent.changeText(
      screen.getByPlaceholderText('Token from a registered BGG application'),
      '  bgg-token  ',
    );
    await fireEvent.changeText(
      screen.getByPlaceholderText('Optional; the public test key is used by default'),
      '  game-key  ',
    );
    await fireEvent.press(screen.getByText('Save lookup'));

    expect(onSave).toHaveBeenCalledWith(['rpg'], {
      bggToken: 'bgg-token',
      gameUpcKey: 'game-key',
    });
  });

  it('treats whitespace-only keys as unset', async () => {
    const { onSave } = await setup({
      selectedIds: ['rpg'],
      apiKeys: { bggToken: 'existing' },
    });

    await fireEvent.changeText(
      screen.getByPlaceholderText('Token from a registered BGG application'),
      '   ',
    );
    await fireEvent.press(screen.getByText('Save lookup'));

    expect(onSave).toHaveBeenCalledWith(['rpg'], {
      bggToken: undefined,
      gameUpcKey: undefined,
    });
  });

  it('prefills existing API keys', async () => {
    await setup({
      selectedIds: ['rpg'],
      apiKeys: { bggToken: 'saved-token', gameUpcKey: 'saved-key' },
    });

    expect(screen.getByDisplayValue('saved-token')).toBeTruthy();
    expect(screen.getByDisplayValue('saved-key')).toBeTruthy();
  });

  it('closes from the close button', async () => {
    const { onClose } = await setup();
    await fireEvent.press(screen.getByText('Close'));
    expect(onClose).toHaveBeenCalled();
  });
});
