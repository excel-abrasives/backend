-- Product quantities are whole numbers (min 1, max 999999999).
ALTER TABLE `proforma_items` MODIFY `qty` INT NOT NULL;
ALTER TABLE `dispatch_items` MODIFY `qty` INT NOT NULL;
