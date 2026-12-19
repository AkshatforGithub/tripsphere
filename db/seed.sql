-- Demo data. Dates are relative to current_date so the seed never goes stale.
INSERT INTO properties (id, name, city, country, area, timezone, stars, rating, amenities, blurb, lat, lng, hue, tax_pct) VALUES
('p-alfama', 'Casa Alfama',      'Lisbon',    'Portugal',     'Alfama',        'Europe/Lisbon',       4, 4.7, '{wifi,breakfast,terrace}',  'Tiled townhouse above the river with a rooftop terrace.', 38.7116, -9.1301, 18, 6),
('p-tejo',   'Rio Tejo Hotel',   'Lisbon',    'Portugal',     'Cais do Sodré', 'Europe/Lisbon',       3, 4.3, '{wifi,gym}',                'Simple rooms a block from the ferry piers.',              38.7063, -9.1441, 200, 6),
('p-gion',   'Gion Lantern Inn', 'Kyoto',     'Japan',        'Gion',          'Asia/Tokyo',          4, 4.8, '{wifi,breakfast,onsen}',    'Machiya inn with tatami rooms and a cedar bath.',          35.0037, 135.7788, 350, 10),
('p-kamo',   'Kamo River Stay',  'Kyoto',     'Japan',        'Demachiyanagi', 'Asia/Tokyo',          3, 4.4, '{wifi,bikes}',              'Riverside rooms with free bikes for the delta.',          35.0302, 135.7726, 140, 10),
('p-bokaap', 'Bo-Kaap House',    'Cape Town', 'South Africa', 'Bo-Kaap',       'Africa/Johannesburg', 4, 4.6, '{wifi,pool,breakfast}',     'Colourful guesthouse under Signal Hill with a plunge pool.', -33.9206, 18.4153, 45, 15),
('p-camps',  'Camps Bay Suites', 'Cape Town', 'South Africa', 'Camps Bay',     'Africa/Johannesburg', 5, 4.9, '{wifi,pool,gym,breakfast}', 'Ocean-view suites below the Twelve Apostles.',            -33.9508, 18.3776, 190, 15);

INSERT INTO users (id, name, email, role, property_id) VALUES
('u-maya',  'Maya Fernandes', 'maya@example.com',  'traveler', NULL),
('u-jonas', 'Jonas Berg',     'jonas@example.com', 'traveler', NULL),
('u-omar',  'Omar Haddad',    'omar@example.com',  'manager',  'p-alfama'),
('u-lena',  'Lena Novak',     'lena@example.com',  'support',  NULL),
('u-admin', 'Priya Shah',     'priya@example.com', 'admin',    NULL);

INSERT INTO room_types (id, property_id, name, beds, max_guests, base_rate_cents, default_total) VALUES
('r-alfama-dbl',   'p-alfama', 'Deluxe Double', '1 queen',              2, 12800, 4),
('r-alfama-twin',  'p-alfama', 'Twin Room',     '2 singles',            2, 10400, 3),
('r-alfama-loft',  'p-alfama', 'River Loft',    '1 king + sofa bed',    4, 19500, 1),
('r-tejo-std',     'p-tejo',   'Standard',      '1 double',             2,  8600, 8),
('r-tejo-fam',     'p-tejo',   'Family',        '1 double + 2 singles', 4, 13200, 3),
('r-gion-tatami',  'p-gion',   'Tatami Room',   '2 futons',             2, 16500, 4),
('r-gion-suite',   'p-gion',   'Garden Suite',  '1 king',               3, 26000, 1),
('r-kamo-std',     'p-kamo',   'River Double',  '1 double',             2,  9200, 6),
('r-bokaap-dbl',   'p-bokaap', 'Garden Double', '1 queen',              2,  9800, 5),
('r-bokaap-fam',   'p-bokaap', 'Family Room',   '1 queen + bunk',       4, 14500, 2),
('r-camps-ocean',  'p-camps',  'Ocean Suite',   '1 king',               2, 31000, 3),
('r-camps-pent',   'p-camps',  'Penthouse',     '2 kings',              4, 52000, 1);

INSERT INTO inventory (room_type_id, night, total)
SELECT rt.id, d::date, rt.default_total
FROM room_types rt, generate_series(current_date - 30, current_date + 365, interval '1 day') d;

-- Existing bookings (base-rate quotes, tax from the property).
WITH src (ref, user_id, room_type_id, in_off, nights, guests, plan, status) AS (VALUES
  ('TS-8K2Q', 'u-maya',  'r-gion-tatami', 21, 4, 2, 'flex',   'confirmed'),
  ('TS-4MPA', 'u-jonas', 'r-alfama-dbl',   5, 3, 2, 'flex',   'confirmed'),
  ('TS-Q7RD', 'u-jonas', 'r-alfama-loft',  9, 2, 4, 'nonref', 'confirmed'),
  ('TS-ZX3H', 'u-maya',  'r-alfama-twin',  1, 2, 2, 'flex',   'confirmed'),
  ('TS-H2LM', 'u-maya',  'r-tejo-std',   -20, 3, 2, 'flex',   'confirmed'),
  ('TS-C9VB', 'u-jonas', 'r-camps-ocean', 30, 5, 2, 'flex',   'confirmed'),
  ('TS-P4NW', 'u-jonas', 'r-bokaap-dbl',  12, 2, 2, 'flex',   'cancelled')
), priced AS (
  SELECT s.*, rt.property_id, p.tax_pct, rt.base_rate_cents * s.nights AS subtotal,
         (current_date + s.in_off) AS ci, (current_date + s.in_off + s.nights) AS co,
         CASE WHEN s.plan = 'nonref' THEN round(rt.base_rate_cents * s.nights * 0.12)::int ELSE 0 END AS discount
  FROM src s JOIN room_types rt ON rt.id = s.room_type_id JOIN properties p ON p.id = rt.property_id
), totals AS (
  SELECT *, round((subtotal - discount) * tax_pct / 100.0)::int AS tax FROM priced
)
INSERT INTO reservations (ref, user_id, guest_name, guest_email, property_id, room_type_id, check_in, check_out, guests, rate_plan,
                          quote, total_cents, status, cancel_fee_cents, refund_cents, payment_ref, created_at, cancelled_at)
SELECT t.ref, t.user_id, u.name, u.email, t.property_id, t.room_type_id, t.ci, t.co, t.guests, t.plan,
       jsonb_build_object(
         'nights', (SELECT jsonb_agg(jsonb_build_object('night', to_char(g, 'YYYY-MM-DD'), 'rateCents', rt.base_rate_cents, 'label', 'Base'))
                    FROM room_types rt, generate_series(t.ci, t.co - 1, interval '1 day') g WHERE rt.id = t.room_type_id),
         'subtotalCents', t.subtotal, 'discountCents', t.discount, 'taxCents', t.tax,
         'totalCents', t.subtotal - t.discount + t.tax, 'currency', 'EUR', 'ratePlan', t.plan, 'notes', '[]'::jsonb),
       t.subtotal - t.discount + t.tax, t.status,
       CASE WHEN t.status = 'cancelled' THEN 0 END,
       CASE WHEN t.status = 'cancelled' THEN t.subtotal - t.discount + t.tax END,
       'sbx_seed_' || lower(substr(t.ref, 4)), now() - interval '3 days',
       CASE WHEN t.status = 'cancelled' THEN now() - interval '1 day' END
FROM totals t JOIN users u ON u.id = t.user_id;

UPDATE inventory i SET booked = sub.c
FROM (
  SELECT r.room_type_id, g::date AS night, count(*) AS c
  FROM reservations r, generate_series(r.check_in, r.check_out - 1, interval '1 day') g
  WHERE r.status = 'confirmed' GROUP BY 1, 2
) sub
WHERE i.room_type_id = sub.room_type_id AND i.night = sub.night;

INSERT INTO notifications (to_email, subject, body, reservation_id, created_at)
SELECT guest_email, 'Booking confirmed ' || ref, 'Your stay is confirmed.', id, created_at FROM reservations;
INSERT INTO notifications (to_email, subject, body, reservation_id, created_at)
SELECT guest_email, 'Booking cancelled ' || ref, 'Free cancellation. Refund pending.', id, cancelled_at FROM reservations WHERE status = 'cancelled';
