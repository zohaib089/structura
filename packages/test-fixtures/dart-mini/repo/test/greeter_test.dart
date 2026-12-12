import 'package:dart_mini/src/greeter.dart';
import 'package:test/test.dart';

void main() {
  test('greets', () => expect(Greeter().greet('a'), isNotEmpty));
}
