-- D-53: sales-desk write permission backfill for existing sales executives.
UPDATE `users` SET `permissions` = JSON_ARRAY_APPEND(`permissions`, '$', 'sales.work')
  WHERE `role` = 'SALES_EXEC' AND COALESCE(JSON_CONTAINS(`permissions`, '"sales.work"'), 0) = 0;
