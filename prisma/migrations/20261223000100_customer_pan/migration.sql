-- D-52: customer PAN field + data.import permission for managers.
ALTER TABLE `customers` ADD COLUMN `pan` VARCHAR(20) NULL;

UPDATE `users` SET `permissions` = JSON_ARRAY_APPEND(`permissions`, '$', 'data.import')
  WHERE `role` = 'MANAGER' AND COALESCE(JSON_CONTAINS(`permissions`, '"data.import"'), 0) = 0;
