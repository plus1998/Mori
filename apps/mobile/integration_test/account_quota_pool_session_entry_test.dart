import 'package:integration_test/integration_test.dart';

import '../test/account_quota_pool_session_entry_test.dart' as session_tests;

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  session_tests.registerComposerQuotaEntryTest();
}
