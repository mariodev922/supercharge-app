CREATE TABLE boost_payment_orders (
  reference TEXT NOT NULL PRIMARY KEY,
  recipient TEXT NOT NULL,
  owner TEXT NOT NULL,
  amount TEXT NOT NULL,
  signature TEXT UNIQUE
);
