import { zodResolver } from '@hookform/resolvers/zod';
import type { Resolver } from 'react-hook-form';

import { personUpdateSchema } from '@/domain/schemas/people';
import type { PersonDetail, PersonUpdateInput } from '@/domain/types/people';

/** Every field is text in the form; the input is built from what changed. */
export interface PersonFormValues {
  firstNameEn: string;
  middleNameEn: string;
  lastNameEn: string;
  firstNameBg: string;
  middleNameBg: string;
  lastNameBg: string;
  chapterId: string;
  memberType: string;
  diStatus: string;
  advisorStatus: string;
  email: string;
  phone: string;
  addressLine: string;
  city: string;
  postalCode: string;
  country: string;
  birthDate: string;
  demId: string;
}

const NULLABLE = [
  'middleNameEn',
  'firstNameBg',
  'middleNameBg',
  'lastNameBg',
  'diStatus',
  'advisorStatus',
  'email',
  'phone',
  'addressLine',
  'city',
  'postalCode',
  'country',
  'birthDate',
  'demId',
] as const;

export function personToForm(person: PersonDetail): PersonFormValues {
  return {
    firstNameEn: person.firstName.en,
    middleNameEn: person.middleName.en,
    lastNameEn: person.lastName.en,
    firstNameBg: person.firstName.bg,
    middleNameBg: person.middleName.bg,
    lastNameBg: person.lastName.bg,
    chapterId: person.chapterId,
    memberType: person.importedMemberType,
    diStatus: person.diStatus ?? '',
    advisorStatus: person.advisorStatus ?? '',
    email: person.email ?? '',
    phone: person.phone ?? '',
    addressLine: person.addressLine ?? '',
    city: person.city ?? '',
    postalCode: person.postalCode ?? '',
    country: person.country ?? '',
    birthDate: person.birthDate ?? '',
    demId: person.demId ?? '',
  };
}

/** The fields that differ from the starting values; an empty optional value becomes null. */
export function toPersonUpdate(
  values: PersonFormValues,
  initial: PersonFormValues,
): PersonUpdateInput {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(values) as Array<keyof PersonFormValues>) {
    const next = values[key].trim();
    if (next === initial[key].trim()) continue;
    out[key] = next === '' && (NULLABLE as readonly string[]).includes(key) ? null : next;
  }
  return out;
}

export function makeResolver(initial: PersonFormValues) {
  const inner = zodResolver(personUpdateSchema);
  return ((values: PersonFormValues, context: unknown, options: unknown) =>
    inner(
      toPersonUpdate(values, initial),
      context,
      options as never,
    )) as unknown as Resolver<PersonFormValues>;
}
