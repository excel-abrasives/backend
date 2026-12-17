-- Local-dev only. Creates the test database and grants the app user access to both DBs.
CREATE DATABASE IF NOT EXISTS `excel_abrasives`
  CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE DATABASE IF NOT EXISTS `excel_abrasives_test`
  CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

GRANT ALL PRIVILEGES ON `excel_abrasives`.* TO 'excel'@'%';
GRANT ALL PRIVILEGES ON `excel_abrasives_test`.* TO 'excel'@'%';
-- Prisma migrate dev needs to create/drop its shadow database.
GRANT ALL PRIVILEGES ON *.* TO 'excel'@'%' WITH GRANT OPTION;
FLUSH PRIVILEGES;
