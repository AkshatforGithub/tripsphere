-- TripSphere schema. Re-runnable: drops and recreates everything.
DROP TABLE IF EXISTS audit_log, notifications, payment_events, payments, reservations, holds, inventory, room_types, users, properties CASCADE;
DROP FUNCTION IF EXISTS expire_holds() CASCADE;
DROP FUNCTION IF EXISTS reservation_transition() CASCADE;

CREATE TABLE properties (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  city        text NOT NULL,
  country     text NOT NULL,
  area        text NOT NULL,
  timezone    text NOT NULL,
  stars       int  NOT NULL CHECK (stars BETWEEN 1 AND 5),
  rating      numeric(2,1) NOT NULL CHECK (rating BETWEEN 0 AND 5),
  amenities   text[] NOT NULL DEFAULT '{}',
  blurb       text NOT NULL,
  lat         double precision NOT NULL,
  lng         double precision NOT NULL,
  hue         int  NOT NULL,
  tax_pct     int  NOT NULL CHECK (tax_pct BETWEEN 0 AND 40)
);
CREATE INDEX properties_city ON properties (city);

CREATE TABLE users (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  email       text NOT NULL UNIQUE,
  role        text NOT NULL CHECK (role IN ('traveler', 'manager', 'support', 'admin')),
  property_id text REFERENCES properties(id),
  CHECK ((role = 'manager') = (property_id IS NOT NULL))
);

CREATE TABLE room_types (
  id              text PRIMARY KEY,
  property_id     text NOT NULL REFERENCES properties(id),
  name            text NOT NULL,
  beds            text NOT NULL,
  max_guests      int  NOT NULL CHECK (max_guests BETWEEN 1 AND 10),
  base_rate_cents int  NOT NULL CHECK (base_rate_cents > 0),
  default_total   int  NOT NULL CHECK (default_total >= 0)
);
CREATE INDEX room_types_property ON room_types (property_id);

-- One row per room type per night. held + booked can never exceed total: the database is the last line of defence
-- against double booking even if application code is wrong.
CREATE TABLE inventory (
  room_type_id text NOT NULL REFERENCES room_types(id),
  night        date NOT NULL,
  total        int  NOT NULL CHECK (total >= 0),
  held         int  NOT NULL DEFAULT 0 CHECK (held >= 0),
  booked       int  NOT NULL DEFAULT 0 CHECK (booked >= 0),
  rate_cents   int  CHECK (rate_cents IS NULL OR rate_cents >= 1000),
  PRIMARY KEY (room_type_id, night),
  CONSTRAINT no_overbooking CHECK (held + booked <= total)
);

CREATE TABLE holds (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         text NOT NULL REFERENCES users(id),
  room_type_id    text NOT NULL REFERENCES room_types(id),
  check_in        date NOT NULL,
  check_out       date NOT NULL,
  guests          int  NOT NULL CHECK (guests >= 1),
  rate_plan       text NOT NULL CHECK (rate_plan IN ('flex', 'nonref')),
  quote           jsonb NOT NULL,
  total_cents     int  NOT NULL CHECK (total_cents > 0),
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'confirmed', 'released', 'expired')),
  expires_at      timestamptz NOT NULL,
  idempotency_key text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (check_out > check_in),
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX holds_active_expiry ON holds (expires_at) WHERE status = 'active';
CREATE INDEX holds_user ON holds (user_id);

CREATE TABLE reservations (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref              text NOT NULL UNIQUE,
  hold_id          uuid UNIQUE REFERENCES holds(id),
  user_id          text NOT NULL REFERENCES users(id),
  guest_name       text NOT NULL,
  guest_email      text NOT NULL,
  property_id      text NOT NULL REFERENCES properties(id),
  room_type_id     text NOT NULL REFERENCES room_types(id),
  check_in         date NOT NULL,
  check_out        date NOT NULL,
  guests           int  NOT NULL,
  rate_plan        text NOT NULL CHECK (rate_plan IN ('flex', 'nonref')),
  quote            jsonb NOT NULL,
  total_cents      int  NOT NULL CHECK (total_cents > 0),
  status           text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled', 'refunded')),
  cancel_fee_cents int CHECK (cancel_fee_cents >= 0),
  refund_cents     int CHECK (refund_cents >= 0),
  payment_ref      text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  cancelled_at     timestamptz,
  refunded_at      timestamptz,
  CHECK (check_out > check_in),
  CHECK (status = 'confirmed' OR (cancel_fee_cents IS NOT NULL AND refund_cents IS NOT NULL AND cancel_fee_cents + refund_cents = total_cents))
);
CREATE INDEX reservations_user ON reservations (user_id, check_in);
CREATE INDEX reservations_property ON reservations (property_id, check_in);

-- Only forward transitions: confirmed -> cancelled -> refunded.
CREATE FUNCTION reservation_transition() RETURNS trigger AS $$
BEGIN
  IF OLD.status <> NEW.status AND NOT (
    (OLD.status = 'confirmed' AND NEW.status = 'cancelled') OR
    (OLD.status = 'cancelled' AND NEW.status = 'refunded')
  ) THEN
    RAISE EXCEPTION 'invalid status transition % -> %', OLD.status, NEW.status USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER reservation_transition BEFORE UPDATE ON reservations FOR EACH ROW EXECUTE FUNCTION reservation_transition();

CREATE TABLE payments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hold_id       uuid NOT NULL REFERENCES holds(id),
  provider_ref  text NOT NULL UNIQUE,
  amount_cents  int  NOT NULL CHECK (amount_cents > 0),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed', 'refund_due', 'refunded')),
  failure       text,
  guest         jsonb NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_hold ON payments (hold_id);
-- At most one successful payment per hold.
CREATE UNIQUE INDEX payments_one_success ON payments (hold_id) WHERE status = 'succeeded';

-- Provider callbacks, deduplicated by the provider's event id.
CREATE TABLE payment_events (
  event_id     text PRIMARY KEY,
  provider_ref text NOT NULL,
  payload      jsonb NOT NULL,
  outcome      text NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id             bigserial PRIMARY KEY,
  to_email       text NOT NULL,
  subject        text NOT NULL,
  body           text NOT NULL,
  reservation_id uuid REFERENCES reservations(id),
  status         text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'failed')),
  attempts       int  NOT NULL DEFAULT 1,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id         bigserial PRIMARY KEY,
  entity     text NOT NULL,
  entity_id  text NOT NULL,
  action     text NOT NULL,
  actor      text,
  detail     jsonb NOT NULL DEFAULT '{}',
  at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_entity ON audit_log (entity, entity_id);

-- Expire overdue holds and hand their nights back to inventory, in one statement.
-- Row locks on holds make this safe to run concurrently with payment confirmation.
CREATE FUNCTION expire_holds() RETURNS int AS $$
DECLARE n int;
BEGIN
  WITH expired AS (
    UPDATE holds SET status = 'expired'
    WHERE status = 'active' AND expires_at < now()
    RETURNING id, room_type_id, check_in, check_out
  ), nights AS (
    SELECT room_type_id, gs::date AS night, count(*) AS c
    FROM expired, generate_series(check_in, check_out - 1, interval '1 day') gs
    GROUP BY 1, 2
  ), upd AS (
    UPDATE inventory i SET held = i.held - nights.c
    FROM nights WHERE i.room_type_id = nights.room_type_id AND i.night = nights.night
    RETURNING 1
  ), audit AS (
    INSERT INTO audit_log (entity, entity_id, action, actor) SELECT 'hold', id::text, 'expired', 'system' FROM expired
  )
  SELECT count(*) INTO n FROM expired;
  RETURN n;
END $$ LANGUAGE plpgsql;
