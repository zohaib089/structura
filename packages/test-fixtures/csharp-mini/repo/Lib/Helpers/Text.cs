using System.Linq;

namespace Mini.Lib.Helpers
{
    public static class Text
    {
        public static string Shout(string s) => new string(s.ToUpperInvariant().ToArray());
    }
}
