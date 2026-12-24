import { For, computed, state, type ComponentOptions } from "@naos-ui/core"

import css from "../../../../shared/form.css?inline"
import { LARGE, SMALL, errorText } from "../../../../shared/form-data.js"
import { CheckboxField } from "./checkbox-field.wc.tsx"
import { RadioField } from "./radio-field.wc.tsx"
import {
  contacts,
  countries,
  errorOf,
  openForm,
  progressText,
  submit,
  totalErrors,
  withParticipant,
  withValue,
  type Registration,
} from "./registration.ts"
import { SelectField } from "./select-field.wc.tsx"
import { TextAreaField } from "./text-area-field.wc.tsx"
import { TextField } from "./text-field.wc.tsx"

export const options = {
  styles: [css],
} satisfies ComponentOptions

/**
 * The fields are form-associated elements in the shadow root of the form, so
 * the browser collects their values like those of native controls.
 */
export function RegistrationApp() {
  const form = state<Registration>(openForm(0))
  const progress = computed(() => progressText(form().participants))
  const errors = computed(() => totalErrors(form().participants, form().submitted))

  return (
    <section class="registration-app">
      <div class="toolbar">
        <button type="button" id="open-small" onClick={() => form.set(openForm(SMALL))}>
          Small form
        </button>
        <button type="button" id="open-large" onClick={() => form.set(openForm(LARGE))}>
          Large form
        </button>
        <button type="button" id="add" onClick={() => form.set(withParticipant(form()))}>
          Add participant
        </button>
        <button type="button" id="close" onClick={() => form.set(openForm(0))}>
          Close
        </button>
      </div>
      <form
        class="registration"
        novalidate
        onSubmit={(event) => {
          event.preventDefault()
          form.set(submit(form(), event.currentTarget as HTMLFormElement))
        }}
      >
        <div class="summary">
          <span class="progress">{progress()}</span>
          <span class="error-count">{errorText(errors())}</span>
        </div>
        <div class="participants">
          <For each={form().participants}>
            {(participant) => (
              <div key={participant.id} class="participant">
                <div class="participant-title">{`Participant ${participant.id}`}</div>
                <TextField
                  field="firstName"
                  label="First name"
                  name={`p${participant.id}.firstName`}
                  value={participant.values.firstName}
                  error={errorOf(participant, "firstName", form().submitted)}
                  onFieldEdit={(event) =>
                    form.set(withValue(form(), participant.id, "firstName", event.detail))
                  }
                />
                <TextField
                  field="lastName"
                  label="Last name"
                  name={`p${participant.id}.lastName`}
                  value={participant.values.lastName}
                  error={errorOf(participant, "lastName", form().submitted)}
                  onFieldEdit={(event) =>
                    form.set(withValue(form(), participant.id, "lastName", event.detail))
                  }
                />
                <TextField
                  field="email"
                  label="Email"
                  type="email"
                  name={`p${participant.id}.email`}
                  value={participant.values.email}
                  error={errorOf(participant, "email", form().submitted)}
                  onFieldEdit={(event) =>
                    form.set(withValue(form(), participant.id, "email", event.detail))
                  }
                />
                <TextField
                  field="phone"
                  label="Phone"
                  type="tel"
                  name={`p${participant.id}.phone`}
                  value={participant.values.phone}
                  error={errorOf(participant, "phone", form().submitted)}
                  onFieldEdit={(event) =>
                    form.set(withValue(form(), participant.id, "phone", event.detail))
                  }
                />
                <TextField
                  field="age"
                  label="Age"
                  type="number"
                  name={`p${participant.id}.age`}
                  value={participant.values.age}
                  error={errorOf(participant, "age", form().submitted)}
                  onFieldEdit={(event) =>
                    form.set(withValue(form(), participant.id, "age", event.detail))
                  }
                />
                <TextField
                  field="street"
                  label="Street"
                  name={`p${participant.id}.street`}
                  value={participant.values.street}
                  error={errorOf(participant, "street", form().submitted)}
                  onFieldEdit={(event) =>
                    form.set(withValue(form(), participant.id, "street", event.detail))
                  }
                />
                <TextField
                  field="city"
                  label="City"
                  name={`p${participant.id}.city`}
                  value={participant.values.city}
                  error={errorOf(participant, "city", form().submitted)}
                  onFieldEdit={(event) =>
                    form.set(withValue(form(), participant.id, "city", event.detail))
                  }
                />
                <SelectField
                  field="country"
                  label="Country"
                  choices={countries}
                  name={`p${participant.id}.country`}
                  value={participant.values.country}
                  error={errorOf(participant, "country", form().submitted)}
                  onFieldEdit={(event) =>
                    form.set(withValue(form(), participant.id, "country", event.detail))
                  }
                />
                <RadioField
                  field="contact"
                  label="Contact me by"
                  choices={contacts}
                  name={`p${participant.id}.contact`}
                  value={participant.values.contact}
                  error={errorOf(participant, "contact", form().submitted)}
                  onFieldEdit={(event) =>
                    form.set(withValue(form(), participant.id, "contact", event.detail))
                  }
                />
                <CheckboxField
                  field="newsletter"
                  label="Send me the newsletter"
                  name={`p${participant.id}.newsletter`}
                  value={participant.values.newsletter}
                  error={errorOf(participant, "newsletter", form().submitted)}
                  onFieldEdit={(event) =>
                    form.set(withValue(form(), participant.id, "newsletter", event.detail))
                  }
                />
                <CheckboxField
                  field="terms"
                  label="I accept the terms"
                  name={`p${participant.id}.terms`}
                  value={participant.values.terms}
                  error={errorOf(participant, "terms", form().submitted)}
                  onFieldEdit={(event) =>
                    form.set(withValue(form(), participant.id, "terms", event.detail))
                  }
                />
                <TextAreaField
                  field="notes"
                  label="Notes"
                  name={`p${participant.id}.notes`}
                  value={participant.values.notes}
                  error={errorOf(participant, "notes", form().submitted)}
                  onFieldEdit={(event) =>
                    form.set(withValue(form(), participant.id, "notes", event.detail))
                  }
                />
              </div>
            )}
          </For>
        </div>
        <div class="actions">
          <button type="submit" class="submit">
            Submit
          </button>
          <button
            type="button"
            class="reset"
            onClick={() => form.set(openForm(form().participants.length))}
          >
            Reset
          </button>
          <output class="result">{form().result}</output>
        </div>
      </form>
    </section>
  )
}
