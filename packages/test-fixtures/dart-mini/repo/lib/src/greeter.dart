import 'dart:async';
import 'dart:io' if (dart.library.html) 'dart:html' show File;
import 'package:http/http.dart' as http;
import 'package:dart_mini/src/util.dart';
import 'package:missing_pkg/missing.dart';
import 'stub.dart'
    if (dart.library.io) 'io_impl.dart'
    if (dart.library.html) 'web_impl.dart';
import 'util.dart' as u show shout;
import 'heavy.dart' deferred as heavy;
import 'gone.dart';

part 'greeter_part.dart';

class Greeter {
  String greet(String name) => u.shout('hello $name');
}
