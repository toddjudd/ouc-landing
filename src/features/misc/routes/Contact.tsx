import { Formik, Field, Form, FormikHelpers, FormikProps } from 'formik';
import { useState } from 'react';
import * as Yup from 'yup';

import { Turnstile } from '@/components/Turnstile';
import { CONTACT_API_URL, CONTACT_EMAIL, TURNSTILE_SITE_KEY } from '@/config';

interface Values {
  fullName: string;
  email: string;
  phoneNumber: string;
  message: string;
  website: string;
}

type Status =
  | { kind: 'idle' }
  | { kind: 'sent' }
  | { kind: 'error'; message: string };

const ContactSchema = Yup.object().shape({
  fullName: Yup.string()
    .min(2, 'Name must be at least 2 characters')
    .max(100, 'Name is too long')
    .required('Required'),
  email: Yup.string().email('Invalid email').max(254).required('Required'),
  phoneNumber: Yup.string().max(40, 'Phone number is too long'),
  message: Yup.string()
    .max(5000, 'Message is too long (5000 characters max)')
    .required('Required'),
});

export const ContactForm = () => {
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [token, setToken] = useState('');
  const [resetKey, setResetKey] = useState(0);

  const handleSubmit = async (
    values: Values,
    { resetForm }: FormikHelpers<Values>
  ) => {
    if (!token) {
      setStatus({
        kind: 'error',
        message:
          'We are still running a quick spam check. Please try again in a few seconds.',
      });
      return;
    }
    setStatus({ kind: 'idle' });
    try {
      const res = await fetch(CONTACT_API_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...values, turnstileToken: token }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Your message could not be sent.');
      }
      resetForm();
      setStatus({ kind: 'sent' });
      // Analytics: a conversion event (no form contents are sent).
      window.posthog?.capture('contact_form_sent');
    } catch (error) {
      window.posthog?.capture('contact_form_failed');
      // Keep what they typed so they can try again.
      setStatus({
        kind: 'error',
        message:
          error instanceof Error && error.message !== 'Failed to fetch'
            ? error.message
            : 'Your message could not be sent.',
      });
    } finally {
      // A Turnstile token works only once.
      setResetKey((k) => k + 1);
    }
  };

  return (
    <div className='relative flex flex-col min-w-0 break-words w-full mb-6 shadow-lg rounded-lg bg-blueGray-200'>
      <Formik
        initialValues={{
          fullName: '',
          email: '',
          phoneNumber: '',
          message: '',
          website: '',
        }}
        validationSchema={ContactSchema}
        onSubmit={handleSubmit}>
        {({ errors, touched, isSubmitting }: FormikProps<Values>) => (
          <Form className='flex-auto p-5 lg:p-10'>
            <h4 className='text-2xl font-semibold'>Want to work with us?</h4>
            <p className='leading-relaxed mt-1 mb-4 text-blueGray-500'>
              Complete this form and we will get back to you within 24 hours.
            </p>
            <div className='relative w-full mb-3 mt-8'>
              <label
                className='block uppercase text-blueGray-600 text-xs font-bold mb-2'
                htmlFor='fullName'>
                Full Name
              </label>
              <Field
                type='text'
                className={
                  'border-0 px-3 py-3 placeholder-blueGray-300 text-blueGray-600 bg-white rounded text-sm shadow focus:outline-none focus:ring w-full ease-linear transition-all duration-150' +
                  (errors.fullName && touched.fullName
                    ? ' outline outline-3 outline-red-600'
                    : '')
                }
                placeholder='Full Name'
                id='fullName'
                name='fullName'
              />
              {errors.fullName && touched.fullName && (
                <p className='text-red-600 text-xs text-right pt-2 font-bold'>
                  {errors.fullName}
                </p>
              )}
            </div>

            <div className='relative w-full mb-3'>
              <label
                className='block uppercase text-blueGray-600 text-xs font-bold mb-2'
                htmlFor='email'>
                Email
              </label>
              <Field
                type='email'
                className={
                  'border-0 px-3 py-3 placeholder-blueGray-300 text-blueGray-600 bg-white rounded text-sm shadow focus:outline-none focus:ring w-full ease-linear transition-all duration-150' +
                  (errors.email && touched.email
                    ? ' outline outline-3 outline-red-600'
                    : '')
                }
                placeholder='Email'
                id='email'
                name='email'
              />
              {errors.email && touched.email && (
                <p className='text-red-600 text-xs text-right pt-2 font-bold'>
                  {errors.email}
                </p>
              )}
            </div>

            <div className='relative w-full mb-3'>
              <label
                className='block uppercase text-blueGray-600 text-xs font-bold mb-2'
                htmlFor='phoneNumber'>
                Phone Number
              </label>
              <Field
                className={
                  'border-0 px-3 py-3 placeholder-blueGray-300 text-blueGray-600 bg-white rounded text-sm shadow focus:outline-none focus:ring w-full ease-linear transition-all duration-150' +
                  (errors.phoneNumber && touched.phoneNumber
                    ? ' outline outline-3 outline-red-600'
                    : '')
                }
                placeholder='(435) 555-5555'
                id='phoneNumber'
                name='phoneNumber'
              />
              {errors.phoneNumber && touched.phoneNumber && (
                <p className='text-red-600 text-xs text-right pt-2 font-bold'>
                  {errors.phoneNumber}
                </p>
              )}
            </div>

            <div className='relative w-full mb-3'>
              <label
                className='block uppercase text-blueGray-600 text-xs font-bold mb-2'
                htmlFor='message'>
                Message
              </label>
              <Field
                id='message'
                name='message'
                as='textarea'
                rows={4}
                cols={80}
                className={
                  'border-0 px-3 py-3 placeholder-blueGray-300 text-blueGray-600 bg-white rounded text-sm shadow focus:outline-none focus:ring w-full' +
                  (errors.message && touched.message
                    ? ' outline outline-3 outline-red-600'
                    : '')
                }
                placeholder='Type a message...'
              />
              {errors.message && touched.message && (
                <p className='text-red-600 text-xs text-right pt-2 font-bold'>
                  {errors.message}
                </p>
              )}
            </div>
            {/* Honeypot: hidden from people, filled in by bots. */}
            <div
              aria-hidden='true'
              style={{ position: 'absolute', left: '-10000px', top: 'auto' }}>
              <label htmlFor='website'>Website</label>
              <Field
                id='website'
                name='website'
                type='text'
                tabIndex={-1}
                autoComplete='off'
              />
            </div>

            <Turnstile
              siteKey={TURNSTILE_SITE_KEY}
              onToken={setToken}
              resetKey={resetKey}
            />

            <div aria-live='polite'>
              {status.kind === 'sent' && (
                <p className='mt-4 p-3 rounded bg-emerald-100 text-emerald-800 text-sm font-semibold text-center'>
                  Thanks! Your message was sent. We will get back to you soon.
                </p>
              )}
              {status.kind === 'error' && (
                <p className='mt-4 p-3 rounded bg-red-100 text-red-800 text-sm font-semibold text-center'>
                  {status.message} You can also email us at{' '}
                  <a className='underline' href={`mailto:${CONTACT_EMAIL}`}>
                    {CONTACT_EMAIL}
                  </a>
                  .
                </p>
              )}
            </div>

            <div className='text-center mt-6'>
              <button
                className={
                  'bg-blueGray-800 text-white active:bg-blueGray-600 text-sm font-bold uppercase px-6 py-3 rounded shadow hover:shadow-lg outline-none focus:outline-none mr-1 mb-1 ease-linear transition-all duration-150 ' +
                  (isSubmitting ? 'bg-blueGray-600' : '')
                }
                disabled={isSubmitting}
                type='submit'>
                {isSubmitting ? 'Sending...' : 'Send Message'}
              </button>
            </div>
          </Form>
        )}
      </Formik>
    </div>
  );
};
