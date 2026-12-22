import { describe, expect, it } from 'vitest';

import { nameKey, toCyrillic, toLatin } from './translit.ts';

describe('toLatin (Streamlined System, Act of 2009)', () => {
  it.each([
    ['София', 'Sofia'],
    ['България', 'Balgaria'],
    ['Щастие', 'Shtastie'],
    ['Юлия', 'Yulia'],
    ['Ямбол', 'Yambol'],
    ['Жичка', 'Zhichka'],
    ['Чавдар', 'Chavdar'],
    ['Цар', 'Tsar'],
    ['Христо', 'Hristo'],
    ['Шумен', 'Shumen'],
    ['Съединение', 'Saedinenie'],
    ['Мария', 'Maria'],
    ['Йордан', 'Yordan'],
    ['Пловдив', 'Plovdiv'],
    ['Варна', 'Varna'],
    ['Велико Търново', 'Veliko Tarnovo'],
    ['Бургас', 'Burgas'],
    ['Дьо Моле', 'Dyo Mole'],
    ['Кальо', 'Kalyo'],
    ['ЖЕНЯ', 'ZHENYA'],
  ])('%s is %s', (cyrillic, latin) => {
    expect(toLatin(cyrillic)).toBe(latin);
  });

  it('keeps non-Cyrillic text', () => {
    expect(toLatin('Ivan 3')).toBe('Ivan 3');
  });
});

describe('toCyrillic (the way back, as far as it is invertible)', () => {
  it.each([
    ['Sofia', 'София'],
    ['Shtastie', 'Щастие'],
    ['Yulia', 'Юлия'],
    ['Yambol', 'Ямбол'],
    ['Zhichka', 'Жичка'],
    ['Chavdar', 'Чавдар'],
    ['Tsar', 'Цар'],
    ['Hristo', 'Христо'],
    ['Kalyo', 'Кальо'],
    ['Veliko Tarnovo', 'Велико Тарново'],
  ])('%s is %s', (latin, cyrillic) => {
    expect(toCyrillic(latin)).toBe(cyrillic);
  });

  it('round-trips names without ъ and ь', () => {
    for (const name of ['Христо', 'Юлия', 'Жичка', 'Щастие', 'Чавдар', 'Цар', 'Ямбол', 'Мария']) {
      expect(toCyrillic(toLatin(name))).toBe(name);
    }
  });
});

describe('nameKey', () => {
  it('compares a Cyrillic name with its Latin form regardless of order', () => {
    expect(nameKey('Иван Петров')).toBe(nameKey('Petrov Ivan'));
    expect(nameKey('Иван Петров')).not.toBe(nameKey('Ivan Petrova'));
  });
});
