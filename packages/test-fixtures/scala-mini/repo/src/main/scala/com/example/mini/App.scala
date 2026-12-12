package com.example
package mini

import scala.collection.mutable
import java.util.Locale
import cats.syntax.all.*
import com.example.mini.util.Strings
import com.example.mini.missing.Thing

object App {
  def main(args: Array[String]): Unit = {
    import com.example.mini.model.User
    println(Strings.greet(User("world")))
  }
}
