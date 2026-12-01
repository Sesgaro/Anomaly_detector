import 'package:flutter_test/flutter_test.dart';
import 'package:rai_mod_app/main.dart';

void main() {
  testWidgets('Carga pantalla principal RAI-MOD', (WidgetTester tester) async {
    await tester.pumpWidget(const RaymodApp());
    expect(find.text('RAI-MOD'), findsOneWidget);
  });
}