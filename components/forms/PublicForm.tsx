'use client';

import {
  useSyncExternalStore,
  type ComponentPropsWithoutRef,
  type FormEvent,
} from 'react';
import { reveal } from '@/lib/forms/reveal';

const noChanges = () => () => {};

interface PublicFormProps extends Omit<
  ComponentPropsWithoutRef<'form'>,
  'method' | 'onSubmit'
> {
  /** A request is open. */
  busy: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  /** Layout classes for the fields; the form itself takes `className`. */
  fieldsClassName?: string;
}

/**
 * The one form element of the public pages (UNI-4204).
 *
 * Its fields are locked while a request is open, so nobody types something that
 * the answer then replaces, and until the page can send, so a form never leaves
 * as a plain browser submit. It is a POST in any case: what a person writes
 * must not end up in the address bar.
 */
export function PublicForm({
  busy,
  onSubmit,
  fieldsClassName = 'contents',
  children,
  ...form
}: PublicFormProps) {
  const attached = useSyncExternalStore(
    noChanges,
    () => true,
    () => false
  );
  return (
    <form
      {...form}
      method="post"
      onSubmit={event => {
        const element = event.currentTarget;
        onSubmit(event);
        // A second refusal in a row reuses the same alert, so its ref does not fire again.
        setTimeout(() => reveal(element.querySelector('[role="alert"]')));
      }}
    >
      <fieldset disabled={busy || !attached} className={fieldsClassName}>
        {children}
      </fieldset>
    </form>
  );
}
