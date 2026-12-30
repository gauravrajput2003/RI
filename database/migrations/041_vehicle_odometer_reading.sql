-- Total Km = entered odometer + distance recorded since that reading was entered.
-- odometer_set_at marks when the reading applies; existing vehicles start counting from now.
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS odometer_set_at timestamptz NOT NULL DEFAULT now();
CREATE OR REPLACE FUNCTION vehicles_odometer_reading() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.odometer IS DISTINCT FROM OLD.odometer THEN NEW.odometer_set_at := now(); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS vehicles_odometer_reading ON vehicles;
CREATE TRIGGER vehicles_odometer_reading BEFORE UPDATE OF odometer ON vehicles FOR EACH ROW EXECUTE FUNCTION vehicles_odometer_reading();